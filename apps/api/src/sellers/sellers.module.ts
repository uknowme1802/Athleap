import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminService } from "./admin.service";
import { AdminController, SellersController } from "./sellers.controller";
import { SellersService } from "./sellers.service";

@Module({
  imports: [AuthModule],
  controllers: [SellersController, AdminController],
  providers: [SellersService, AdminService],
  exports: [SellersService],
})
export class SellersModule {}
