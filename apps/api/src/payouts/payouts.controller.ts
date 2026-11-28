import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { exportQuery, generateBody, paidBody, payoutsQuery, PayoutsService } from "./payouts.service";

/** A store owner's own statements. */
@Controller("seller/payouts")
@UseGuards(AuthGuard)
export class SellerPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.payouts.listMine(user.id, parseOrThrow(payoutsQuery, query));
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.payouts.getMine(user.id, id);
  }
}

/** What Athleap staff do to pay sellers. */
@Controller("admin/payouts")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  list(@Query() query: unknown) {
    return this.payouts.list(parseOrThrow(payoutsQuery, query));
  }

  /** Bank transfer file. Declared before ":id" so "export" is not read as an id. */
  @Get("export")
  @Header("Content-Type", "text/csv; charset=utf-8")
  @Header("Content-Disposition", 'attachment; filename="athleap-payouts.csv"')
  export(@Query() query: unknown) {
    return this.payouts.exportCsv(parseOrThrow(exportQuery, query).status);
  }

  @Post("generate")
  @HttpCode(200)
  generate(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.payouts.generate(user.id, parseOrThrow(generateBody, body ?? {}));
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.payouts.get(id);
  }

  @Post(":id/approve")
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.payouts.approve(user.id, id);
  }

  @Post(":id/paid")
  @HttpCode(200)
  paid(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.payouts.markPaid(user.id, id, parseOrThrow(paidBody, body ?? {}));
  }

  @Post(":id/discard")
  @HttpCode(200)
  discard(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.payouts.discard(user.id, id);
  }
}
