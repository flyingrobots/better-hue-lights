import { describe, expect, test } from "bun:test";
import { briefError, warningNotice } from "../web/src/lib/warnings.ts";

const silent = "device (light) c3f8a615-7e09-4b2d-a5d4-60b19e2c8f03 has communication issues, command (.on.on) may not have effect";

describe("write notices", () => {
  test("turns silent-light warnings into one short notice", () => {
    expect(warningNotice([silent, silent])).toBe("Some lights did not answer.");
  });

  test("keeps device ids out of the notice", () => {
    const notice = warningNotice([silent, "bridge is busy"]);
    expect(notice).toBe("bridge is busy");
    expect(notice).not.toContain("18c7f790");
  });

  test("shortens a warning that would spill across the page", () => {
    const notice = warningNotice(["The bridge reported a write warning that names every field on every light and would otherwise fill the page."]);
    expect(notice).toBe("The bridge stored the change with a warning.");
  });

  test("drops a long error instead of showing the bridge dump", () => {
    expect(briefError(`${silent}; ${silent}`)).toBeNull();
  });

  test("keeps a short error the person can read", () => {
    expect(briefError("request failed (502)")).toBe("request failed (502)");
  });
});
