import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";

type Tx = Prisma.TransactionClient;

/** Wrong codes allowed before the code stops working and staff must call the customer. */
export const COD_MAX_CODE_FAILURES = 5;
/** Codes that can be sent for one order, the first one included. */
export const COD_MAX_CODES_SENT = 3;

export const confirmCodeBody = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the text message") });
export const codStaffBody = z.object({
  action: z.enum(["confirm", "no_answer", "resend"]),
  note: z.string().trim().max(300).optional(),
});

const hash = (orderId: string, code: string) => createHash("sha256").update(`${orderId}:${code}`).digest("hex");

/**
 * Cash on delivery orders are checked with the customer before anything is prepared: they get a 6-digit
 * code by text message and enter it on the order page, or staff phone them and confirm by hand. Until
 * then the parcels cannot move (see AdminOrdersService.setParcelStatus).
 */
@Injectable()
export class CodConfirmationService {
  /** Off under tests so ordinary tests can ship cash orders at once; the confirmation tests switch it on. COD_CONFIRMATION=off turns it off elsewhere. */
  enabled = process.env.NODE_ENV !== "test" && process.env.COD_CONFIRMATION !== "off";

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Called when a cash on delivery order is placed: marks it as waiting and texts the code. */
  async start(tx: Tx, order: { id: string; number: string; userId: string }) {
    if (!this.enabled) return;
    const code = String(randomInt(100_000, 1_000_000));
    await tx.order.update({
      where: { id: order.id },
      data: { codConfirmation: "PENDING", codConfirmCodeHash: hash(order.id, code), codCodesSent: 1, codCodeFailures: 0 },
    });
    await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "PLACED", note: "Waiting for the customer to confirm this cash on delivery order" } });
    await this.notifications.toUser(tx, order.userId, { name: "COD_CONFIRM", orderNumber: order.number, code }, `cod-code:${order.id}:1`, { alwaysSms: true });
  }

  /** The customer types the code from the text message. */
  async confirmByCode(userId: string, number: string, rawCode: string) {
    const order = await this.db.order.findFirst({ where: { number, userId }, select: { id: true, codConfirmation: true, codConfirmCodeHash: true, codCodeFailures: true } });
    if (!order) throw new NotFoundException("That order does not exist");
    if (order.codConfirmation === "CONFIRMED") return { confirmed: true };
    if (order.codConfirmation !== "PENDING" || !order.codConfirmCodeHash) throw new ConflictException("This order does not need confirming");
    if (order.codCodeFailures >= COD_MAX_CODE_FAILURES) {
      throw new ConflictException("Too many wrong codes. We will call you on your delivery number to confirm this order.");
    }
    const given = Buffer.from(hash(order.id, rawCode));
    const wanted = Buffer.from(order.codConfirmCodeHash);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      const updated = await this.db.order.update({ where: { id: order.id }, data: { codCodeFailures: { increment: 1 } }, select: { codCodeFailures: true } });
      const left = COD_MAX_CODE_FAILURES - updated.codCodeFailures;
      throw new BadRequestException(left > 0 ? `That code is not right. You have ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. We will call you on your delivery number to confirm this order.");
    }
    await this.db.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: order.id, codConfirmation: "PENDING" },
        data: { codConfirmation: "CONFIRMED", codConfirmedAt: new Date(), codConfirmedVia: "CUSTOMER_CODE", codConfirmCodeHash: null },
      });
      if (r.count === 0) return;
      await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "PLACED", note: "Customer confirmed the cash on delivery order with the text message code" } });
    });
    return { confirmed: true };
  }

  /** The customer asks for the code again (a few times at most). */
  async resendToCustomer(userId: string, number: string) {
    const order = await this.db.order.findFirst({ where: { number, userId }, select: { id: true } });
    if (!order) throw new NotFoundException("That order does not exist");
    await this.resend(order.id);
    return { sent: true };
  }

  private async resend(orderId: string) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { id: true, number: true, userId: true, codConfirmation: true, codCodesSent: true } });
      if (o.codConfirmation !== "PENDING") throw new ConflictException("This order does not need confirming");
      if (o.codCodesSent >= COD_MAX_CODES_SENT) throw new ConflictException("The code has been sent the most times it can be. We will call you to confirm this order.");
      const code = String(randomInt(100_000, 1_000_000));
      const n = o.codCodesSent + 1;
      await tx.order.update({ where: { id: o.id }, data: { codConfirmCodeHash: hash(o.id, code), codCodesSent: n, codCodeFailures: 0 } });
      await this.notifications.toUser(tx, o.userId, { name: "COD_CONFIRM", orderNumber: o.number, code }, `cod-code:${o.id}:${n}`, { alwaysSms: true });
    });
  }

  /** Staff phoned the customer: confirm the order, log an unanswered call, or send a fresh code. */
  async staffAction(adminId: string, number: string, input: z.infer<typeof codStaffBody>) {
    const order = await this.db.order.findUnique({ where: { number }, select: { id: true, status: true, codConfirmation: true } });
    if (!order) throw new NotFoundException("Order not found");
    if (order.codConfirmation !== "PENDING") throw new ConflictException("This order is not waiting for confirmation");
    if (order.status !== "PLACED") throw new ConflictException("This order is no longer open");

    if (input.action === "resend") {
      await this.resend(order.id);
      return;
    }
    await this.db.$transaction(async (tx) => {
      if (input.action === "confirm") {
        const r = await tx.order.updateMany({
          where: { id: order.id, codConfirmation: "PENDING" },
          data: { codConfirmation: "CONFIRMED", codConfirmedAt: new Date(), codConfirmedVia: "STAFF_CALL", codConfirmedById: adminId, codConfirmCodeHash: null },
        });
        if (r.count === 0) throw new ConflictException("This order was just updated. Please reload.");
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "PLACED", note: input.note ? `Confirmed with the customer by phone: ${input.note}` : "Confirmed with the customer by phone" } });
        await tx.auditLog.create({ data: { actorId: adminId, action: "order.cod_confirmed", entityType: "Order", entityId: order.id, after: { via: "STAFF_CALL", note: input.note ?? null } } });
      } else {
        const o = await tx.order.update({ where: { id: order.id }, data: { codCallAttempts: { increment: 1 } }, select: { codCallAttempts: true } });
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "PLACED", note: `Called the customer, no answer (attempt ${o.codCallAttempts})${input.note ? `: ${input.note}` : ""}` } });
        await tx.auditLog.create({ data: { actorId: adminId, action: "order.cod_no_answer", entityType: "Order", entityId: order.id, after: { attempt: o.codCallAttempts, note: input.note ?? null } } });
      }
    });
  }
}
