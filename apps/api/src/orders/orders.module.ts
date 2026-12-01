import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CouponsModule } from "../coupons/coupons.module";
import { FraudModule } from "../fraud/fraud.module";
import { InvoicesModule } from "../invoices/invoices.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { PaymentGatewayModule } from "../payments/payment-gateway.module";
import { AdminOrdersController } from "./admin-orders.controller";
import { AdminOrdersService } from "./admin-orders.service";
import { CodConfirmationService } from "./cod-confirmation.service";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";

@Module({
  imports: [AuthModule, CouponsModule, FraudModule, InvoicesModule, NotificationsModule, PaymentGatewayModule],
  controllers: [OrdersController, AdminOrdersController],
  providers: [OrdersService, AdminOrdersService, CodConfirmationService],
  // The payment screens call markPaid on this service.
  exports: [OrdersService, AdminOrdersService, CodConfirmationService],
})
export class OrdersModule {}
