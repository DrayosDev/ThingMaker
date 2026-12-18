import { expect, it } from "vitest";
import { cleanKey, money } from "./deepseek";

it("shows money with its symbol and enough digits", () => {
  expect(money(9.4, "USD")).toBe("$9.40");
  expect(money(0.004, "USD")).toBe("$0.004");
  expect(money(0, "USD")).toBe("$0.00");
  expect(money(50, "CNY")).toBe("¥50.00");
  expect(money(1, "EUR")).toBe("EUR 1.00");
});

it("cleans a pasted key", () => {
  expect(cleanKey("  sk-abc\n")).toBe("sk-abc");
});
