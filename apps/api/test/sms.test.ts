import { ConsoleSmsSender, smsSenderFor } from "../src/auth/sms.sender";

describe("sms sender selection", () => {
  it("uses the console sender in development and tests", () => {
    expect(smsSenderFor({ NODE_ENV: "development" })).toBeInstanceOf(ConsoleSmsSender);
    expect(smsSenderFor({ NODE_ENV: "test" })).toBeInstanceOf(ConsoleSmsSender);
  });

  it("refuses to print sign-in codes to the log in production", () => {
    expect(() => smsSenderFor({ NODE_ENV: "production" })).toThrow(/No SMS provider/);
    expect(() => smsSenderFor({ NODE_ENV: "production", ALLOW_CONSOLE_SMS: "yes" })).toThrow();
  });

  it("allows it on a private staging site when asked for explicitly", () => {
    expect(smsSenderFor({ NODE_ENV: "production", ALLOW_CONSOLE_SMS: "true" })).toBeInstanceOf(ConsoleSmsSender);
  });
});
