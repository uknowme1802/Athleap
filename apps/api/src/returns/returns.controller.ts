import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { adminReturnsQuery, decisionBody, myReturnsQuery, receiveBody, refundBody, requestReturnBody } from "./returns.dto";
import { ReturnsService } from "./returns.service";

/** A customer's own returns. */
@Controller("returns")
@UseGuards(AuthGuard)
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Post()
  request(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.returns.request(user.id, parseOrThrow(requestReturnBody, body));
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.returns.listMine(user.id, parseOrThrow(myReturnsQuery, query));
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.returns.getMine(user.id, id);
  }
}

/** What Looma staff do with return requests. */
@Controller("admin/returns")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@Query() query: unknown) {
    return this.returns.list(parseOrThrow(adminReturnsQuery, query));
  }

  @Get(":id")
  get(@Param("id") id: string) {
    return this.returns.get(id);
  }

  @Post(":id/decision")
  @HttpCode(200)
  decide(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.returns.decide(user.id, id, parseOrThrow(decisionBody, body));
  }

  @Post(":id/picked-up")
  @HttpCode(200)
  pickedUp(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.returns.markPickedUp(user.id, id);
  }

  @Post(":id/receive")
  @HttpCode(200)
  receive(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.returns.receive(user.id, id, parseOrThrow(receiveBody, body));
  }

  @Post(":id/refund")
  @HttpCode(200)
  refund(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() body: unknown) {
    return this.returns.refund(user.id, id, parseOrThrow(refundBody, body ?? {}));
  }
}
