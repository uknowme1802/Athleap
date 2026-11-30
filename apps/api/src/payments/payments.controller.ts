import { Body, Controller, Get, Headers, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { PaymentGateway } from "./payment.gateway";
import { cardBody, PaymentsService, simulateBody } from "./payments.service";

/** A customer paying for one of their own orders. */
@Controller("orders")
@UseGuards(AuthGuard)
export class OrderPaymentController {
  constructor(private readonly payments: PaymentsService) {}

  @Get(":number/payment")
  session(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.payments.session(user.id, number);
  }

  @Post(":number/payment/card")
  @HttpCode(200)
  card(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.payments.payCard(user.id, number, parseOrThrow(cardBody, body));
  }

  /** Only with the demo provider. */
  @Post(":number/payment/simulate")
  @HttpCode(200)
  simulate(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.payments.simulate(user.id, number, parseOrThrow(simulateBody, body).outcome);
  }
}

@Controller("payments")
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly gateway: PaymentGateway,
  ) {}

  /** Which ways to pay online are switched on. The checkout page asks this. */
  @Get("options")
  options() {
    return this.payments.options();
  }

  /** Where the payment provider reports payments. The provider's own signature is the credential. */
  @Post("webhook")
  @HttpCode(200)
  async webhook(@Headers() headers: Record<string, string | string[] | undefined>, @Body() body: unknown) {
    const out = await this.payments.applyEvent(this.gateway.parseWebhook(headers, body));
    return { ok: true, applied: out.applied };
  }
}
