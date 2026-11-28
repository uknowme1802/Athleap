import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminReturnsController, ReturnsController } from "./returns.controller";
import { ReturnsService } from "./returns.service";

@Module({
  imports: [AuthModule],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnsService],
})
export class ReturnsModule {}
