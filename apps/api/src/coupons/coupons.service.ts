import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Coupon, Prisma } from "@prisma/client";
import { z } from "zod";
import { couponDiscount, couponProblem } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";

type Tx = Prisma.TransactionClient;

const code = z
  .string()
  .trim()
  .min(3)
  .max(30)
  .regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - and _ only")
  .transform((s) => s.toUpperCase());

const aedToFils = z.number().min(0.01).max(100_000).transform((n) => Math.round(n * 100));
const date = z.string().datetime({ offset: true }).transform((s) => new Date(s));

const couponFields = z.object({
  description: z.string().trim().max(200).nullable().optional(),
  type: z.enum(["PERCENT", "FIXED"]),
  /** Percent (1-100) or AED, depending on the type. */
  value: z.number().positive().max(100_000),
  maxDiscountAed: aedToFils.nullable().optional(),
  minSubtotalAed: aedToFils.nullable().optional(),
  maxUses: z.number().int().min(1).max(10_000_000).nullable().optional(),
  perUserLimit: z.number().int().min(1).max(1000).nullable().optional(),
  startsAt: date.nullable().optional(),
  endsAt: date.nullable().optional(),
  isActive: z.boolean().optional(),
});

function checkRules(v: { type?: string; value?: number; startsAt?: Date | null; endsAt?: Date | null }) {
  if (v.type === "PERCENT" && v.value !== undefined && (!Number.isInteger(v.value) || v.value > 100)) {
    throw new BadRequestException("A percentage must be a whole number from 1 to 100");
  }
  if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) throw new BadRequestException("The end date must be after the start date");
}

export const createCouponBody = couponFields.extend({ code });
export const updateCouponBody = couponFields.partial();
export const checkCouponBody = z.object({ code: z.string().trim().min(1).max(40) });

/** `orderCount` is every order that ever used the coupon, cancelled ones included: those keep it from being deleted. */
export function couponView(c: Coupon, orderCount = 0) {
  return {
    orderCount,
    id: c.id,
    code: c.code,
    description: c.description,
    type: c.type,
    value: c.value,
    maxDiscountFils: c.maxDiscountFils,
    minSubtotalFils: c.minSubtotalFils,
    maxUses: c.maxUses,
    perUserLimit: c.perUserLimit,
    usedCount: c.usedCount,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    isActive: c.isActive,
    createdAt: c.createdAt,
  };
}

/** A code that cannot be used. The message is shown to the customer as it is. */
export class CouponRejected extends BadRequestException {}

@Injectable()
export class CouponsService {
  constructor(private readonly db: PrismaService) {}

  // ───────────────────────────── customer side ─────────────────────────────

  /**
   * Looks a code up for this customer and works out the discount. Throws a plain message if it cannot be used.
   * Checkout runs this inside its transaction after locking the cart row, so the per-customer limit cannot be raced.
   */
  async validate(db: Tx | PrismaService, userId: string, rawCode: string, subtotalFils: number) {
    const coupon = await db.coupon.findUnique({ where: { code: rawCode.trim().toUpperCase() } });
    if (!coupon) throw new CouponRejected("That coupon code is not valid");
    const problem = couponProblem(coupon, subtotalFils);
    if (problem) throw new CouponRejected(problem);
    if (coupon.perUserLimit !== null) {
      const used = await db.couponRedemption.count({ where: { couponId: coupon.id, userId } });
      if (used >= coupon.perUserLimit) throw new CouponRejected("You have already used this coupon");
    }
    const discountFils = couponDiscount(coupon, subtotalFils);
    if (discountFils <= 0) throw new CouponRejected("This coupon does not reduce this order");
    return { coupon, discountFils };
  }

  /** What the cart page shows: the discount for the signed-in customer's current cart. */
  async check(userId: string, code: string) {
    const lines = await this.db.cartItem.findMany({ where: { cart: { userId } }, include: { offer: { select: { priceFils: true } } } });
    const subtotal = lines.reduce((n, l) => n + l.offer.priceFils * l.quantity, 0);
    if (subtotal === 0) throw new CouponRejected("Your cart is empty");
    const { coupon, discountFils } = await this.validate(this.db, userId, code, subtotal);
    return { code: coupon.code, description: coupon.description, discountFils };
  }

  /** Counts the use. The condition keeps a coupon with a use limit from going over it when two orders race. */
  async redeem(tx: Tx, couponId: string, userId: string, orderId: string) {
    const n = await tx.$executeRaw`
      UPDATE "Coupon" SET "usedCount" = "usedCount" + 1
      WHERE "id" = ${couponId} AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
    if (n === 0) throw new CouponRejected("This coupon has been fully used");
    await tx.couponRedemption.create({ data: { couponId, userId, orderId } });
  }

  /** The order was cancelled before it went out: the coupon use goes back. Safe to call for orders without a coupon. */
  async release(tx: Tx, orderId: string) {
    const r = await tx.couponRedemption.findUnique({ where: { orderId } });
    if (!r) return;
    await tx.couponRedemption.delete({ where: { id: r.id } });
    await tx.$executeRaw`UPDATE "Coupon" SET "usedCount" = GREATEST("usedCount" - 1, 0) WHERE "id" = ${r.couponId}`;
  }

  // ───────────────────────────── admin side ─────────────────────────────

  async list() {
    const rows = await this.db.coupon.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { _count: { select: { orders: true } } } });
    return rows.map((c) => couponView(c, c._count.orders));
  }

  async create(adminId: string, input: z.infer<typeof createCouponBody>) {
    checkRules({ type: input.type, value: input.value, startsAt: input.startsAt, endsAt: input.endsAt });
    if (await this.db.coupon.findUnique({ where: { code: input.code } })) throw new ConflictException("A coupon with this code already exists");
    // A fixed value is entered in AED; store fils.
    const value = input.type === "FIXED" ? Math.round(input.value * 100) : input.value;
    const created = await this.db.$transaction(async (tx) => {
      const c = await tx.coupon.create({
        data: {
          code: input.code,
          description: input.description ?? null,
          type: input.type,
          value,
          maxDiscountFils: input.type === "PERCENT" ? (input.maxDiscountAed ?? null) : null,
          minSubtotalFils: input.minSubtotalAed ?? null,
          maxUses: input.maxUses ?? null,
          perUserLimit: input.perUserLimit ?? null,
          startsAt: input.startsAt ?? null,
          endsAt: input.endsAt ?? null,
          isActive: input.isActive ?? true,
        },
      });
      await tx.auditLog.create({ data: { actorId: adminId, action: "coupon.created", entityType: "Coupon", entityId: c.id, after: { code: c.code, type: c.type, value: c.value } } });
      return c;
    });
    return couponView(created);
  }

  async update(adminId: string, id: string, input: z.infer<typeof updateCouponBody>) {
    const current = await this.db.coupon.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("Coupon not found");
    const type = input.type ?? current.type;
    if (type !== current.type && current.usedCount > 0) {
      throw new ConflictException("This coupon has been used, so its type cannot change. Create a new coupon instead.");
    }
    // The value is read in the unit of the type being saved (percent or AED).
    let value = current.value;
    if (input.value !== undefined) value = type === "FIXED" ? Math.round(input.value * 100) : input.value;
    else if (type !== current.type) throw new BadRequestException("Enter a value for the new type");
    checkRules({
      type,
      value: type === "PERCENT" ? value : undefined,
      startsAt: input.startsAt === undefined ? current.startsAt : input.startsAt,
      endsAt: input.endsAt === undefined ? current.endsAt : input.endsAt,
    });
    const updated = await this.db.$transaction(async (tx) => {
      const c = await tx.coupon.update({
        where: { id },
        data: {
          type,
          value,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.maxDiscountAed !== undefined ? { maxDiscountFils: input.maxDiscountAed } : {}),
          ...(input.minSubtotalAed !== undefined ? { minSubtotalFils: input.minSubtotalAed } : {}),
          ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
          ...(input.perUserLimit !== undefined ? { perUserLimit: input.perUserLimit } : {}),
          ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
          ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(type === "FIXED" ? { maxDiscountFils: null } : {}),
        },
      });
      await tx.auditLog.create({ data: { actorId: adminId, action: "coupon.updated", entityType: "Coupon", entityId: id, before: couponView(current) as object, after: couponView(c) as object } });
      return c;
    });
    return couponView(updated);
  }

  /** Coupons that were used stay (orders point at them); turn them off instead. */
  async remove(adminId: string, id: string) {
    const c = await this.db.coupon.findUnique({ where: { id } });
    if (!c) throw new NotFoundException("Coupon not found");
    if (c.usedCount > 0 || (await this.db.order.count({ where: { couponId: id } })) > 0) {
      throw new ConflictException("This coupon has been used on orders, so it cannot be deleted. Switch it off instead.");
    }
    await this.db.$transaction(async (tx) => {
      await tx.coupon.delete({ where: { id } });
      await tx.auditLog.create({ data: { actorId: adminId, action: "coupon.deleted", entityType: "Coupon", entityId: id, before: { code: c.code } } });
    });
    return { ok: true };
  }
}
