import { normalizeUaeMobile } from "@looma/shared";

describe("normalizeUaeMobile", () => {
  it.each([
    ["0501234567", "+971501234567"],
    ["501234567", "+971501234567"],
    ["971501234567", "+971501234567"],
    ["+971 50 123 4567", "+971501234567"],
    ["00971-55-123-4567", "+971551234567"],
    ["(052) 123 4567", "+971521234567"],
  ])("accepts %s", (input, expected) => {
    expect(normalizeUaeMobile(input)).toBe(expected);
  });

  it.each(["", "12345", "+14155550123", "0412345678", "050123456", "05012345678", "abc", "0571234567"])(
    "rejects %s",
    (input) => {
      expect(normalizeUaeMobile(input)).toBeNull();
    },
  );
});
