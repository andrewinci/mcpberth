import { describe, expect, it } from "vitest";
import { freeSlots } from "../src/connectors/google-calendar.js";
import { generateToken, SecretBox } from "../src/crypto.js";
import { isEmailAllowed, loadEnv } from "../src/env.js";
import { RateLimiter } from "../src/mcp/rate-limit.js";

const env = {
  BASE_URL: "https://mcp.example.com/",
  MCPBERTH_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  SESSION_SECRET: "s".repeat(32),
  OIDC_ISSUER: "https://id.example.com",
  OIDC_CLIENT_ID: "id",
  OIDC_CLIENT_SECRET: "secret",
};

describe("env", () => {
  it("names every missing or malformed variable", () => {
    expect(() => loadEnv({ ...env, SESSION_SECRET: "short", OIDC_ISSUER: "" })).toThrow(
      /SESSION_SECRET[\s\S]*OIDC_ISSUER: is required/,
    );
  });

  it("needs a complete login method", () => {
    const none = { ...env, OIDC_ISSUER: "", OIDC_CLIENT_ID: "", OIDC_CLIENT_SECRET: "" };
    expect(() => loadEnv(none)).toThrow(/ADMIN_USERNAME: set ADMIN_USERNAME/);
    expect(() => loadEnv({ ...none, ADMIN_USERNAME: "a" })).toThrow(/ADMIN_PASSWORD: is required/);
    expect(() => loadEnv({ ...env, OIDC_CLIENT_ID: "" })).toThrow(/OIDC_CLIENT_ID: is required/);
  });

  it("needs both halves of the Google client", () => {
    expect(() => loadEnv({ ...env, GOOGLE_CLIENT_ID: "id" })).toThrow(
      /GOOGLE_CLIENT_SECRET: is required/,
    );
  });

  it("applies defaults and allowlists", () => {
    const open = loadEnv(env);
    expect(open).toMatchObject({ BASE_URL: "https://mcp.example.com", PORT: 8080 });
    expect(isEmailAllowed(open, "anyone@x.com")).toBe(true);
    const closed = loadEnv({ ...env, ALLOWED_EMAIL_DOMAINS: "Example.com" });
    expect(isEmailAllowed(closed, "a@EXAMPLE.com")).toBe(true);
    expect(isEmailAllowed(closed, "a@evil-example.com")).toBe(false);
  });
});

describe("crypto", () => {
  it("round-trips secrets and binds them to their row", () => {
    const box = new SecretBox(env.MCPBERTH_ENCRYPTION_KEY);
    const sealed = box.encrypt("hello", "a:key");
    expect(box.decrypt(sealed, "a:key")).toBe("hello");
    expect(box.encrypt("hello", "a:key")).not.toBe(sealed);
    expect(() => box.decrypt(sealed, "b:key")).toThrow();
  });

  it("generates tokens in the documented format", () => {
    expect(generateToken()).toMatch(/^mb_[0-9A-Za-z]{32}$/);
  });
});

it("limits requests per minute", () => {
  const limiter = new RateLimiter(2);
  expect([limiter.hit("a", 0), limiter.hit("a", 0), limiter.hit("a", 1000)]).toEqual([0, 0, 59]);
  expect(limiter.hit("b", 1000)).toBe(0);
  expect(limiter.hit("a", 60_000)).toBe(0);
});

it("forgets keys whose window has passed", () => {
  const limiter = new RateLimiter(1);
  for (let i = 0; i < 1000; i++) limiter.hit(`ip-${i}`, 0);
  limiter.hit("late", 60_000);
  expect(limiter["windows"].size).toBe(1);
});

it("reads TRUST_PROXY as a flag or a list of addresses", () => {
  expect(loadEnv(env).TRUST_PROXY).toBe(false);
  expect(loadEnv({ ...env, TRUST_PROXY: "true" }).TRUST_PROXY).toBe(true);
  expect(loadEnv({ ...env, TRUST_PROXY: "10.0.0.1, 172.16.0.0/12" }).TRUST_PROXY).toBe(
    "10.0.0.1,172.16.0.0/12",
  );
});

it("computes free slots around overlapping busy periods", () => {
  const at = (time: string) => `2026-01-01T${time}:00.000Z`;
  const busy = [
    { start: at("11:00"), end: at("12:00") },
    { start: at("09:30"), end: at("11:30") },
    { start: at("12:15"), end: at("13:00") },
  ];
  expect(freeSlots(busy, at("09:00"), at("14:00"), 30)).toEqual([
    { start: at("09:00"), end: at("09:30") },
    { start: at("13:00"), end: at("14:00") },
  ]);
});
