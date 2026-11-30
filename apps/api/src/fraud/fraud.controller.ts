import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { blockBody, FraudService } from "./fraud.service";

/** Phone numbers and addresses that may not check out. */
@Controller("admin/fraud/blocklist")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class FraudController {
  constructor(private readonly fraud: FraudService) {}

  @Get()
  list() {
    return this.fraud.listBlocked();
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.fraud.block(user.id, parseOrThrow(blockBody, body));
  }

  @Delete(":id")
  @HttpCode(200)
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.fraud.unblock(user.id, id);
  }
}
