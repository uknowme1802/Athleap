import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { CONFIG, loadConfig } from "../config";
import { AuthController, MeController } from "./auth.controller";
import { AuthGuard, RolesGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { SmsSender, smsSenderFor } from "./sms.sender";

const config = loadConfig();

@Module({
  imports: [JwtModule.register({ secret: config.JWT_SECRET, global: false })],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    AuthGuard,
    RolesGuard,
    { provide: CONFIG, useValue: config },
    { provide: SmsSender, useFactory: () => smsSenderFor() },
  ],
  // Other modules (cart, orders, seller centre) import AuthModule to use the guards.
  exports: [AuthGuard, RolesGuard, JwtModule],
})
export class AuthModule {}
