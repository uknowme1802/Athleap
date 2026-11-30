import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { InvoicesModule } from "../invoices/invoices.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { PaymentGatewayModule } from "../payments/payment-gateway.module";
import { AdminReturnsController, ReturnsController } from "./returns.controller";
import { ReturnsService } from "./returns.service";

@Module({
  imports: [AuthModule, InvoicesModule, NotificationsModule, PaymentGatewayModule],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnsService],
})
export class ReturnsModule {}
