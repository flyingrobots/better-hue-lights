import { describe, expect, test } from "bun:test";
import { parseBrowseLine, parseLookup } from "../src/mdns-parse.ts";

describe("mDNS parsing", () => {
  test("reads a Hue bridge browse line", () => {
    const hit = parseBrowseLine(
      " 5:12:25.089  Add        2  12 local.               _hue._tcp.           Hue Bridge - 123456",
    );
    expect(hit?.instanceName).toBe("Hue Bridge - 123456");
  });

  test("reads host and bridge id from a lookup", () => {
    const service = parseLookup(
      "Hue\\032Bridge\\032-\\032123456._hue._tcp.local. can be reached at 001788123456.local.:443 (interface 12)\n bridgeid=001788fffe123456 modelid=BSB002\n",
    );
    expect(service).toEqual({
      host: "001788123456.local",
      port: 443,
      bridgeId: "001788fffe123456",
      modelId: "BSB002",
    });
  });
});
