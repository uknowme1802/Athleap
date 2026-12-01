import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminCouponsController, CouponsController } from "./coupons.controller";
import { CouponsService } from "./coupons.service";

@Module({
  imports: [AuthModule],
  controllers: [CouponsController, AdminCouponsController],
  providers: [CouponsService],
  // Checkout and order cancellation use and give back coupon uses.
  exports: [CouponsService],
})
export class CouponsModule {}
