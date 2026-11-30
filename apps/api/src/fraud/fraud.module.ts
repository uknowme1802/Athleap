import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { FraudController } from "./fraud.controller";
import { FraudService } from "./fraud.service";

@Module({
  imports: [AuthModule],
  controllers: [FraudController],
  providers: [FraudService],
  // Checkout asks this service whether an order is safe to place.
  exports: [FraudService],
})
export class FraudModule {}
