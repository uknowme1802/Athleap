import { ConflictException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { NotificationChannel, NotificationStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { AppConfig, CONFIG } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { EmailSender, SmsSender, WhatsappSender } from "./senders";
import { Message, render } from "./templates";

type Tx = Prisma.TransactionClient;

/** A message that fails is tried again after these waits (minutes); after the last one it is marked failed. */
const RETRY_AFTER_MINUTES = [1, 5, 15, 60];
const MAX_ATTEMPTS = RETRY_AFTER_MINUTES.length + 1;
/** A message being sent is hidden from other senders for this long, in case the process dies mid-send. */
const CLAIM_MINUTES = 2;
const SWEEP_EVERY_MS = 5_000;

export const adminNotificationsQuery = z.object({
  channel: z.enum(["SMS", "EMAIL", "WHATSAPP"]).optional(),
  status: z.enum(["QUEUED", "SENT", "FAILED"]).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/**
 * Order, return and payout messages by text, WhatsApp and email.
 *
 * Callers write a message inside their own transaction (`toUser`, `toSeller`), so it exists only if
 * the event really happened. A background loop then sends what is queued, retrying failures with a
 * growing delay. Each person gets a message on every channel they have switched on and can receive:
 * text messages by default, email once they have added an address, WhatsApp only if they opted in.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly sms: SmsSender,
    private readonly email: EmailSender,
    private readonly whatsapp: WhatsappSender,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  onModuleInit() {
    // Tests drive sending themselves.
    if (process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => {
      this.dispatch().catch((e) => this.log.error(`Sending messages failed: ${e}`));
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ───────────────────────────── writing messages (inside the caller's transaction) ─────────────────────────────

  /**
   * Queues a message for one user on each of their channels. `key` names the event (for example
   * `shipped:<parcelId>`): the same key never produces a second message to the same person.
   */
  async toUser(tx: Tx, userId: string, message: Message, key: string, opts: { alwaysSms?: boolean } = {}): Promise<void> {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { phone: true, email: true, notifySms: true, notifyEmail: true, notifyWhatsapp: true },
    });
    if (!user) return;
    const text = render(message, this.cfg.PUBLIC_WEB_URL);
    const orderNumber = "orderNumber" in message ? message.orderNumber : null;
    const base = { userId, template: message.name, orderNumber };
    const rows: Prisma.NotificationCreateManyInput[] = [];
    // A confirmation code is no use if the customer switched texts off, so it always goes by text.
    if (user.notifySms || opts.alwaysSms) rows.push({ ...base, channel: "SMS", toAddress: user.phone, body: text.short, dedupeKey: `${key}:${userId}:SMS` });
    if (user.notifyWhatsapp) rows.push({ ...base, channel: "WHATSAPP", toAddress: user.phone, body: text.short, dedupeKey: `${key}:${userId}:WHATSAPP` });
    if (user.notifyEmail && user.email) rows.push({ ...base, channel: "EMAIL", toAddress: user.email, subject: text.subject, body: text.long, dedupeKey: `${key}:${userId}:EMAIL` });
    if (rows.length) await tx.notification.createMany({ data: rows, skipDuplicates: true });
  }

  /** Same, for the owner and managers of a seller account. */
  async toSeller(tx: Tx, sellerId: string, message: Message, key: string): Promise<void> {
    const staff = await tx.sellerStaff.findMany({ where: { sellerId, role: { in: ["OWNER", "MANAGER"] } }, select: { userId: true } });
    for (const s of staff) await this.toUser(tx, s.userId, message, key);
  }

  // ───────────────────────────── sending ─────────────────────────────

  /** Sends what is due. Safe to run from several processes at once: each message is claimed before it is sent. */
  async dispatch(limit = 50): Promise<{ sent: number; failed: number; retrying: number }> {
    if (this.running) return { sent: 0, failed: 0, retrying: 0 };
    this.running = true;
    try {
      // The column holds UTC wall-clock time, but a JS date reaches SQL as timestamptz, which Postgres
      // converts using the database session's time zone. Converting to UTC explicitly keeps the
      // comparison right wherever the database runs; otherwise retry delays would be off by hours.
      const now = new Date();
      const claimedUntil = new Date(now.getTime() + CLAIM_MINUTES * 60_000);
      const claimed = await this.db.$queryRaw<{ id: string }[]>`
        UPDATE "Notification"
        SET "attempts" = "attempts" + 1, "nextAttemptAt" = (${claimedUntil} AT TIME ZONE 'UTC')
        WHERE "id" IN (
          SELECT "id" FROM "Notification"
          WHERE "status" = 'QUEUED' AND "nextAttemptAt" <= (${now} AT TIME ZONE 'UTC')
          ORDER BY "createdAt" LIMIT ${limit}
          FOR UPDATE SKIP LOCKED)
        RETURNING "id"`;
      const result = { sent: 0, failed: 0, retrying: 0 };
      if (claimed.length === 0) return result;

      const rows = await this.db.notification.findMany({ where: { id: { in: claimed.map((c) => c.id) } }, orderBy: { createdAt: "asc" } });
      for (const n of rows) {
        try {
          await this.deliver(n.channel, n.toAddress, n.subject, n.body);
          await this.db.notification.update({ where: { id: n.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
          result.sent++;
        } catch (e) {
          const error = String(e instanceof Error ? e.message : e).slice(0, 300);
          const giveUp = n.attempts >= MAX_ATTEMPTS;
          await this.db.notification.update({
            where: { id: n.id },
            data: giveUp
              ? { status: "FAILED", lastError: error }
              : { lastError: error, nextAttemptAt: new Date(Date.now() + RETRY_AFTER_MINUTES[n.attempts - 1]! * 60_000) },
          });
          if (giveUp) {
            result.failed++;
            this.log.error(`Message ${n.id} (${n.template} by ${n.channel}) failed for good: ${error}`);
          } else result.retrying++;
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  private deliver(channel: NotificationChannel, to: string, subject: string | null, body: string): Promise<void> {
    switch (channel) {
      case "SMS":
        return this.sms.send(to, body);
      case "WHATSAPP":
        return this.whatsapp.send(to, body);
      case "EMAIL":
        return this.email.send({ to, subject: subject ?? "Athleap", text: body });
    }
  }

  // ───────────────────────────── the admin inbox ─────────────────────────────

  async list(q: { channel?: NotificationChannel; status?: NotificationStatus; q?: string; page: number; limit: number }) {
    const term = q.q?.trim();
    const where: Prisma.NotificationWhereInput = {
      channel: q.channel,
      status: q.status,
      ...(term
        ? { OR: [{ toAddress: { contains: term, mode: "insensitive" } }, { orderNumber: { contains: term, mode: "insensitive" } }, { template: { contains: term, mode: "insensitive" } }] }
        : {}),
    };
    const [total, rows, counts] = await Promise.all([
      this.db.notification.count({ where }),
      this.db.notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
      this.db.notification.groupBy({ by: ["status"], _count: true }),
    ]);
    return {
      items: rows.map((n) => ({
        id: n.id,
        channel: n.channel,
        to: n.toAddress,
        template: n.template,
        subject: n.subject,
        body: n.body,
        orderNumber: n.orderNumber,
        status: n.status,
        attempts: n.attempts,
        lastError: n.lastError,
        createdAt: n.createdAt,
        sentAt: n.sentAt,
      })),
      total,
      page: q.page,
      limit: q.limit,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Partial<Record<NotificationStatus, number>>,
    };
  }

  /** Puts a failed message back in the queue for another go. */
  async retry(id: string) {
    const res = await this.db.notification.updateMany({ where: { id, status: "FAILED" }, data: { status: "QUEUED", attempts: 0, nextAttemptAt: new Date(), lastError: null } });
    if (res.count === 0) {
      const n = await this.db.notification.findUnique({ where: { id }, select: { status: true } });
      if (!n) throw new NotFoundException("Message not found");
      throw new ConflictException("Only a failed message can be retried");
    }
    return { id, status: "QUEUED" as const };
  }
}
