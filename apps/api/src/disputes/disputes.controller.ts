import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, AuthUser, CurrentUser, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { adminDisputesQuery, customerMessageBody, disputeStatusBody, DisputesService, openDisputeBody, resolveBody, staffMessageBody } from "./disputes.service";

/** A customer reports a problem with an order and follows it. */
@Controller()
@UseGuards(AuthGuard)
export class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Get("orders/:number/disputes")
  forOrder(@CurrentUser() user: AuthUser, @Param("number") number: string) {
    return this.disputes.forOrder(user.id, number);
  }

  @Post("orders/:number/disputes")
  open(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.disputes.open(user.id, number, parseOrThrow(openDisputeBody, body));
  }

  @Post("disputes/:number/messages")
  @HttpCode(200)
  message(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.disputes.customerMessage(user.id, number, parseOrThrow(customerMessageBody, body).body);
  }
}

@Controller("admin/disputes")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminDisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Get()
  list(@Query() query: unknown) {
    return this.disputes.list(parseOrThrow(adminDisputesQuery, query));
  }

  @Get(":number")
  get(@Param("number") number: string) {
    return this.disputes.get(number);
  }

  @Post(":number/messages")
  @HttpCode(200)
  message(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.disputes.staffMessage(user.id, number, parseOrThrow(staffMessageBody, body));
  }

  @Post(":number/status")
  @HttpCode(200)
  status(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    parseOrThrow(disputeStatusBody, body);
    return this.disputes.startReview(user.id, number);
  }

  @Post(":number/resolve")
  @HttpCode(200)
  resolve(@CurrentUser() user: AuthUser, @Param("number") number: string, @Body() body: unknown) {
    return this.disputes.resolve(user.id, number, parseOrThrow(resolveBody, body));
  }
}
