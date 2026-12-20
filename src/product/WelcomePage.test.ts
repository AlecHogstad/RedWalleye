import { describe, expect, it } from "vitest";
import { normalizeJoinCode } from "./WelcomePage";

describe("normalizeJoinCode", () => {
  it("upper-cases and strips spaces and dashes", () => {
    expect(normalizeJoinCode(" abc-1 23 ")).toBe("ABC123");
  });
  it("pulls the code out of a pasted invite link", () => {
    expect(normalizeJoinCode("https://alechogstad.github.io/RedWalleye/#/j/Qx7k2P")).toBe("QX7K2P");
  });
  it("is empty for nothing usable", () => {
    expect(normalizeJoinCode(" - ")).toBe("");
  });
});
