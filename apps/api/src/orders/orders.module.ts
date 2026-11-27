import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { OrdersController } from "./orders.controller";
import { OrdersService } from "./orders.service";

@Module({
  imports: [AuthModule],
  controllers: [OrdersController],
  providers: [OrdersService],
  // Payments (phase 3) calls markPaid on this service.
  exports: [OrdersService],
})
export class OrdersModule {}
