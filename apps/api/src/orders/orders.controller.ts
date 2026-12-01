import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { CodConfirmationService, confirmCodeBody } from "./cod-confirmation.service";
import { cancelReasonBody, checkoutBody, listOrdersQuery } from "./orders.dto";
import { OrdersService } from "./orders.service";

@Controller("orders")
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly cod: CodConfirmationService,
  ) {}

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

  /** The customer types the 6-digit code sent by text message to confirm a cash on delivery order. */
  @Post(":number/confirm-cod")
  @HttpCode(200)
  async confirmCod(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    await this.cod.confirmByCode(user.id, number, parseOrThrow(confirmCodeBody, body).code);
    return this.orders.get(user.id, number);
  }

  @Post(":number/resend-cod-code")
  @HttpCode(200)
  resendCodCode(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.cod.resendToCustomer(user.id, number);
  }

  @Post(":number/cancel")
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.orders.cancel(user.id, number, parseOrThrow(cancelReasonBody, body));
  }
}
