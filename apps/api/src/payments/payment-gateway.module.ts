import { Module } from "@nestjs/common";
import { gatewayFor, PaymentGateway } from "./payment.gateway";
import { RefundService } from "./refund.service";

/** The payment provider and refunds. Kept apart from the payment screens so orders and returns can use it without a loop. */
@Module({
  providers: [{ provide: PaymentGateway, useFactory: () => gatewayFor() }, RefundService],
  exports: [PaymentGateway, RefundService],
})
export class PaymentGatewayModule {}
