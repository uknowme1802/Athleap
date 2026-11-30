import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { OrdersModule } from "../orders/orders.module";
import { OrderPaymentController, PaymentsController } from "./payments.controller";
import { PaymentGatewayModule } from "./payment-gateway.module";
import { PaymentsService } from "./payments.service";

@Module({
  imports: [AuthModule, OrdersModule, PaymentGatewayModule],
  controllers: [OrderPaymentController, PaymentsController],
  providers: [PaymentsService],
})
export class PaymentsModule {}
