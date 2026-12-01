import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { cancelReasonBody, checkoutBody, listOrdersQuery } from "./orders.dto";
import { OrdersService } from "./orders.service";

@Controller("orders")
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /** Places an order from the signed-in customer's cart. */
  @Post()
  checkout(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.orders.checkout(user.id, parseOrThrow(checkoutBody, body));
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const { page, limit } = parseOrThrow(listOrdersQuery, query);
    return this.orders.list(user.id, page, limit);
  }

  @Get(":number")
  get(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.orders.get(user.id, number);
  }

  @Post(":number/cancel")
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.orders.cancel(user.id, number, parseOrThrow(cancelReasonBody, body));
  }
}
