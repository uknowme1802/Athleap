import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { createAddressBody, updateAddressBody } from "./addresses.dto";
import { AddressesService } from "./addresses.service";

@Controller("addresses")
@UseGuards(AuthGuard)
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.addresses.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.addresses.create(user.id, parseOrThrow(createAddressBody, body));
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.addresses.get(user.id, id);
  }

  /** Editing an address that past orders used returns a new address with a new id. */
  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.addresses.update(user.id, id, parseOrThrow(updateAddressBody, body));
  }

  @Put(":id/default")
  setDefault(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.addresses.setDefault(user.id, id);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    await this.addresses.remove(user.id, id);
  }
}
