import { Injectable, Logger } from "@nestjs/common";
import { SmsSender } from "../auth/sms.sender";

export { SmsSender };

/** Sends an email. A real provider (SES, SendGrid, Resend) plugs in here later. */
export abstract class EmailSender {
  abstract send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/** Sends a WhatsApp message. A real provider (Meta's WhatsApp Business API or Twilio) plugs in here later. */
export abstract class WhatsappSender {
  abstract send(phone: string, text: string): Promise<void>;
}

/**
 * Development senders: nothing leaves the machine. The message is printed to the API log, and the
 * Messages page in the admin panel shows every message exactly as the customer would get it.
 */
@Injectable()
export class ConsoleEmailSender extends EmailSender {
  private readonly log = new Logger("Email");
  async send(m: { to: string; subject: string; text: string }) {
    this.log.log(`(dev, not sent) to ${m.to}: ${m.subject}`);
  }
}

@Injectable()
export class ConsoleWhatsappSender extends WhatsappSender {
  private readonly log = new Logger("WhatsApp");
  async send(phone: string, text: string) {
    this.log.log(`(dev, not sent) to ${phone}: ${text}`);
  }
}

/**
 * Until real providers are connected only the console senders exist. They tell the customer nothing,
 * so production refuses to start with them unless ALLOW_CONSOLE_SMS=true is set on purpose (the same
 * switch as for text messages, meant for a private staging site).
 */
function guard(kind: string, env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === "production" && env.ALLOW_CONSOLE_SMS !== "true") {
    throw new Error(`No ${kind} provider is configured, so customers would not get their order updates. Connect a provider, or set ALLOW_CONSOLE_SMS=true on a private staging site.`);
  }
}

export function emailSenderFor(env: NodeJS.ProcessEnv = process.env): EmailSender {
  guard("email", env);
  return new ConsoleEmailSender();
}

export function whatsappSenderFor(env: NodeJS.ProcessEnv = process.env): WhatsappSender {
  guard("WhatsApp", env);
  return new ConsoleWhatsappSender();
}
