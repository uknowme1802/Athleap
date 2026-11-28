import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { AdminPayoutsController, SellerPayoutsController } from "./payouts.controller";
import { PayoutsService } from "./payouts.service";

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [SellerPayoutsController, AdminPayoutsController],
  providers: [PayoutsService],
})
export class PayoutsModule {}
