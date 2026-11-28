import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard, Roles, RolesGuard } from "../auth/auth.guard";
import { parseOrThrow } from "../catalog/catalog.dto";
import { adminNotificationsQuery, NotificationsService } from "./notifications.service";

/** The message log: every text, WhatsApp and email the platform has sent or is about to send. */
@Controller("admin/notifications")
@UseGuards(AuthGuard, RolesGuard)
@Roles("ADMIN")
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query() query: unknown) {
    return this.notifications.list(parseOrThrow(adminNotificationsQuery, query));
  }

  /** Sends whatever is waiting now, instead of waiting for the next few-second sweep. */
  @Post("dispatch")
  @HttpCode(200)
  dispatch() {
    return this.notifications.dispatch();
  }

  @Post(":id/retry")
  @HttpCode(200)
  retry(@Param("id") id: string) {
    return this.notifications.retry(id);
  }
}
