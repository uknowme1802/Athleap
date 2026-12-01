import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { AdminOrdersService, adminOrdersQuery, cancelBody, cancellationDecisionBody, parcelStatusBody, riskDecisionBody } from "./admin-orders.service";

/** Order management and the numbers for the admin home page. */
@Controller("admin")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminOrdersController {
  constructor(private readonly orders: AdminOrdersService) {}

  @Get("stats")
  stats() {
    return this.orders.stats();
  }

  @Get("orders")
  list(@Query() query: unknown) {
    return this.orders.list(parseOrThrow(adminOrdersQuery, query));
  }

  @Get("orders/:number")
  get(@Param("number") number: string) {
    return this.orders.get(number);
  }

  @Post("orders/:number/parcels/:parcelId/status")
  @HttpCode(200)
  setParcelStatus(
    @CurrentUser() user: AuthUser,
    @Param("number") number: string,
    @Param("parcelId") parcelId: string,
    @Body() body: unknown,
  ) {
    return this.orders.setParcelStatus(user.id, number, parcelId, parseOrThrow(parcelStatusBody, body));
  }

  @Post("orders/:number/risk")
  @HttpCode(200)
  decideRisk(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.orders.decideRisk(user.id, number, parseOrThrow(riskDecisionBody, body));
  }

  @Post("orders/:number/cancel")
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.orders.cancel(user.id, number, parseOrThrow(cancelBody, body ?? {}));
  }

  @Post("orders/:number/cancellation")
  @HttpCode(200)
  decideCancellation(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.orders.decideCancellation(user.id, number, parseOrThrow(cancellationDecisionBody, body));
  }
}
