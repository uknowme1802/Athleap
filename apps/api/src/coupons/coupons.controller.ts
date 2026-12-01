import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { checkCouponBody, createCouponBody, CouponsService, updateCouponBody } from "./coupons.service";

/** A customer tries a code on their cart before checking out. */
@Controller("coupons")
@UseGuards(AuthGuard)
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Post("check")
  @HttpCode(200)
  check(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.coupons.check(user.id, parseOrThrow(checkCouponBody, body).code);
  }
}

@Controller("admin/coupons")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminCouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get()
  list() {
    return this.coupons.list();
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.coupons.create(user.id, parseOrThrow(createCouponBody, body));
  }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.coupons.update(user.id, id, parseOrThrow(updateCouponBody, body));
  }

  @Delete(":id")
  @HttpCode(200)
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.coupons.remove(user.id, id);
  }
}
