import { describe, expect, it } from "vitest";

import { clientIp, verifyClientKey } from "./verify-rate-limit";

/* MEM-08-3: the client key the verify page sends to the per-IP rate limit. */

const h = (values: Record<string, string>) => new Headers(values);

describe("clientIp", () => {
  it("prefers the IP Netlify sets itself over headers a visitor can send", () => {
    expect(
      clientIp(h({ "x-nf-client-connection-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1", "x-real-ip": "198.51.100.2" })),
    ).toBe("203.0.113.7");
  });

  it("falls back to the first x-forwarded-for entry, then x-real-ip", () => {
    expect(clientIp(h({ "x-forwarded-for": " 198.51.100.1 , 10.0.0.1" }))).toBe("198.51.100.1");
    expect(clientIp(h({ "x-real-ip": "2001:DB8::1" }))).toBe("2001:db8::1");
  });

  it("ignores values that are not IP addresses", () => {
    expect(clientIp(h({ "x-nf-client-connection-ip": "<script>", "x-forwarded-for": "evil.example.com", "x-real-ip": "203.0.113.9" }))).toBe(
      "203.0.113.9",
    );
    expect(clientIp(h({}))).toBe("unknown");
  });
});

describe("verifyClientKey", () => {
  it("is a lowercase hex SHA-256, the format verify_member() requires", () => {
    expect(verifyClientKey("203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is the same for one visitor and different for another", () => {
    expect(verifyClientKey("203.0.113.7")).toBe(verifyClientKey("203.0.113.7"));
    expect(verifyClientKey("203.0.113.7")).not.toBe(verifyClientKey("203.0.113.8"));
  });

  it("never contains the IP address itself", () => {
    expect(verifyClientKey("203.0.113.7")).not.toContain("203");
  });
});
