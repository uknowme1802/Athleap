import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Address, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { CreateAddress, MAX_ADDRESSES, UpdateAddress } from "./addresses.dto";

type Tx = Prisma.TransactionClient;

/** What the customer sees; internal columns stay private. */
function view(a: Address) {
  return {
    id: a.id,
    label: a.label,
    fullName: a.fullName,
    phone: a.phone,
    emirate: a.emirate,
    area: a.area,
    building: a.building,
    flat: a.flat,
    latitude: a.latitude,
    longitude: a.longitude,
    isDefault: a.isDefault,
  };
}

const active = (userId: string) => ({ userId, deletedAt: null });

@Injectable()
export class AddressesService {
  constructor(private readonly db: PrismaService) {}

  /** The default address first, then newest. */
  async list(userId: string) {
    const rows = await this.db.address.findMany({
      where: active(userId),
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    return { items: rows.map(view) };
  }

  async get(userId: string, id: string) {
    return view(await this.find(this.db, userId, id));
  }

  /** The first address a customer saves becomes their default. */
  async create(userId: string, body: CreateAddress) {
    const { isDefault: wantDefault, ...data } = body;
    const created = await this.db.$transaction(async (tx) => {
      const count = await tx.address.count({ where: active(userId) });
      if (count >= MAX_ADDRESSES) throw new ConflictException(`You can save at most ${MAX_ADDRESSES} addresses`);
      const isDefault = wantDefault === true || count === 0;
      if (isDefault) await this.clearDefault(tx, userId);
      return tx.address.create({ data: { ...data, userId, isDefault } });
    });
    return view(created);
  }

  /**
   * Edits an address. One that past orders were shipped to is never changed in place (that would
   * rewrite where those orders went): it is archived and a new address with the edits replaces it,
   * so its id changes.
   */
  async update(userId: string, id: string, body: UpdateAddress) {
    const { isDefault: makeDefault, ...changes } = body;
    const updated = await this.db.$transaction(async (tx) => {
      const current = await this.find(tx, userId, id);
      const becomesDefault = current.isDefault || makeDefault === true;
      if (makeDefault) await this.clearDefault(tx, userId);

      const usedByOrders = (await tx.order.count({ where: { addressId: id } })) > 0;
      if (!usedByOrders) {
        return tx.address.update({ where: { id }, data: { ...changes, isDefault: becomesDefault } });
      }
      await tx.address.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
      const { id: _id, createdAt: _c, deletedAt: _d, ...copy } = current;
      return tx.address.create({ data: { ...copy, ...changes, isDefault: becomesDefault } });
    });
    return view(updated);
  }

  async setDefault(userId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      await this.find(tx, userId, id);
      await this.clearDefault(tx, userId);
      await tx.address.update({ where: { id }, data: { isDefault: true } });
    });
    return this.list(userId);
  }

  /**
   * Removes an address. One used by past orders is archived rather than deleted. If it was the
   * default, the most recently added remaining address takes over.
   */
  async remove(userId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const current = await this.find(tx, userId, id);
      const usedByOrders = (await tx.order.count({ where: { addressId: id } })) > 0;
      if (usedByOrders) await tx.address.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
      else await tx.address.delete({ where: { id } });

      if (current.isDefault) {
        const next = await tx.address.findFirst({
          where: active(userId),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
  }

  private async find(db: Tx | PrismaService, userId: string, id: string) {
    const address = await db.address.findFirst({ where: { id, ...active(userId) } });
    if (!address) throw new NotFoundException("That address does not exist");
    return address;
  }

  private async clearDefault(tx: Tx, userId: string) {
    await tx.address.updateMany({ where: { ...active(userId), isDefault: true }, data: { isDefault: false } });
  }
}
