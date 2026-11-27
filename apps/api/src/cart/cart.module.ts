import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CartController, CartPreviewController } from "./cart.controller";
import { CartService } from "./cart.service";

@Module({
  imports: [AuthModule],
  controllers: [CartController, CartPreviewController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
