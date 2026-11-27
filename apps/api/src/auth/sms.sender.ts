import { Injectable, Logger } from "@nestjs/common";

/** Sends a text message. The real provider (Unifonic or Twilio) is added in phase 3. */
export abstract class SmsSender {
  abstract send(phone: string, message: string): Promise<void>;
}

/** Development sender: prints the message to the API console instead of sending an SMS. */
@Injectable()
export class ConsoleSmsSender extends SmsSender {
  private readonly log = new Logger("SMS");
  async send(phone: string, message: string) {
    this.log.warn(`(dev, not sent) to ${phone}: ${message}`);
  }
}

/**
 * Picks the SMS sender. Until a real provider is connected (phase 3), only the console sender
 * exists, and it prints sign-in codes to the log, so production refuses to start with it unless
 * ALLOW_CONSOLE_SMS=true is set on purpose (for a staging site whose logs only the team can read).
 */
export function smsSenderFor(env: NodeJS.ProcessEnv = process.env): SmsSender {
  if (env.NODE_ENV === "production" && env.ALLOW_CONSOLE_SMS !== "true") {
    throw new Error(
      "No SMS provider is configured. Sign-in codes would be printed to the log. " +
        "Connect a provider, or set ALLOW_CONSOLE_SMS=true on a private staging site.",
    );
  }
  return new ConsoleSmsSender();
}
