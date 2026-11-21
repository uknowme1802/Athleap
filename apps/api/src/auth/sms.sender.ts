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
