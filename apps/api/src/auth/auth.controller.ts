import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { parseOrThrow } from "../catalog/catalog.dto";
import { AuthService } from "./auth.service";
import { AuthGuard, AuthUser, CurrentUser } from "./auth.guard";
import {
  passwordLoginBody,
  refreshBody,
  requestOtpBody,
  setPasswordBody,
  updateMeBody,
  verifyOtpBody,
} from "./auth.dto";

// Per-IP limits on top of the per-phone limits inside the service.
const strict = { default: { limit: 10, ttl: 60_000 } };

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("otp/request")
  @HttpCode(200)
  @Throttle(strict)
  requestOtp(@Body() body: unknown) {
    return this.auth.requestOtp(parseOrThrow(requestOtpBody, body).phone);
  }

  @Post("otp/verify")
  @HttpCode(200)
  @Throttle(strict)
  async verifyOtp(@Body() body: unknown) {
    const { phone, code } = parseOrThrow(verifyOtpBody, body);
    const { user, tokens, isNewUser } = await this.auth.verifyOtp(phone, code);
    return { ...tokens, isNewUser, user: await this.auth.me(user.id) };
  }

  @Post("login")
  @HttpCode(200)
  @Throttle(strict)
  async login(@Body() body: unknown) {
    const { email, password } = parseOrThrow(passwordLoginBody, body);
    const { user, tokens } = await this.auth.loginWithPassword(email, password);
    return { ...tokens, user: await this.auth.me(user.id) };
  }

  @Post("refresh")
  @HttpCode(200)
  @Throttle(strict)
  refresh(@Body() body: unknown) {
    return this.auth.refresh(parseOrThrow(refreshBody, body).refreshToken);
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Body() body: unknown) {
    await this.auth.logout(parseOrThrow(refreshBody, body).refreshToken);
  }
}

@Controller("me")
@UseGuards(AuthGuard)
export class MeController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Patch()
  update(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.auth.updateMe(user.id, parseOrThrow(updateMeBody, body));
  }

  @Post("password")
  @HttpCode(204)
  async setPassword(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    await this.auth.setPassword(user.id, parseOrThrow(setPasswordBody, body).password);
  }
}
