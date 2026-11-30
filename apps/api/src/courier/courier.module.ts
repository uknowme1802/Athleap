import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OrdersModule } from "../orders/orders.module";
import { CourierAdapter, courierFor } from "./courier.adapter";
import { AdminCourierController, CourierWebhookController, CustomerTrackingController } from "./courier.controller";
import { CourierService } from "./courier.service";

@Module({
  imports: [AuthModule, NotificationsModule, OrdersModule],
  controllers: [AdminCourierController, CourierWebhookController, CustomerTrackingController],
  providers: [{ provide: CourierAdapter, useFactory: () => courierFor() }, CourierService],
  exports: [CourierService],
})
export class CourierModule {}
