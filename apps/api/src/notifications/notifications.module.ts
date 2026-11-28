import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { smsSenderFor } from "../auth/sms.sender";
import { CONFIG, loadConfig } from "../config";
import { AdminNotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";
import { EmailSender, emailSenderFor, SmsSender, WhatsappSender, whatsappSenderFor } from "./senders";

@Module({
  imports: [AuthModule],
  controllers: [AdminNotificationsController],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    { provide: SmsSender, useFactory: () => smsSenderFor() },
    { provide: EmailSender, useFactory: () => emailSenderFor() },
    { provide: WhatsappSender, useFactory: () => whatsappSenderFor() },
    NotificationsService,
  ],
  // Orders, returns and payouts write their messages through this service.
  exports: [NotificationsService],
})
export class NotificationsModule {}
