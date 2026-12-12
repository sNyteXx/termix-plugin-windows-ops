import { describe, expect, it } from "vitest";
import { snapshot, compare } from "../../src/frontend/report.js";
const data = (Computer: string, BootTime: string, ...names: string[]) => ({
  rows: [
    { Name: "@system", Computer, BootTime },
    ...names.map((Name) => ({ Name })),
  ],
  more: false,
});
describe("Maintenance checks", () => {
  it("tracks reboots and services on the same host only", () => {
    const before = snapshot(1, data("A", "one", "a", "b"));
    const after = snapshot(1, data("A", "two", "b", "c"));
    expect(compare(before, after)).toMatchObject({
      restarted: true,
      missing: [{ Name: "a" }],
      started: [{ Name: "c" }],
    });
    expect(() => compare(before, { ...after, hostId: 2 })).toThrow();
    expect(() => compare(before, snapshot(1, data("B", "one")))).toThrow();
    expect(() => snapshot(1, { ...data("A", "one"), more: true })).toThrow();
    expect(() => snapshot(1, { rows: [], more: false })).toThrow();
  });
});
