import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "./_core/sameOrigin";

const post = (headers: Record<string, string>, extra: Record<string, unknown> = {}) =>
  isSameOriginRequest({ method: "POST", headers, ...extra });

describe("同站请求校验", () => {
  it("GET / HEAD / OPTIONS 直接放行", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(isSameOriginRequest({ method, headers: { origin: "https://evil.example" } })).toBe(true);
    }
  });

  it("无 Origin 的非浏览器请求放行", () => {
    expect(post({ host: "ginkgo.beidoo.asia" })).toBe(true);
  });

  it("Origin 与 Host 一致时放行", () => {
    expect(post({ origin: "http://ginkgo.beidoo.asia", host: "ginkgo.beidoo.asia" })).toBe(true);
  });

  it("Origin 带默认端口与 Host 不带端口视为一致", () => {
    expect(post({ origin: "http://ginkgo.beidoo.asia:80", host: "ginkgo.beidoo.asia" })).toBe(true);
  });

  it("X-Forwarded-Host 多级代理链取第一跳", () => {
    expect(
      post({
        origin: "http://ginkgo.beidoo.asia",
        host: "127.0.0.1:3000",
        "x-forwarded-host": "ginkgo.beidoo.asia, 10.0.0.1",
      }),
    ).toBe(true);
  });

  it("PUBLIC_BASE_URL 作为可信基准，不受反代改写 Host 影响", () => {
    expect(
      post(
        { origin: "http://ginkgo.beidoo.asia", host: "127.0.0.1" },
        { publicBaseUrl: "http://ginkgo.beidoo.asia" },
      ),
    ).toBe(true);
  });

  it("宝塔默认反代：Host 写死 127.0.0.1 且来自本机，放行", () => {
    expect(
      post(
        { origin: "http://ginkgo.beidoo.asia", host: "127.0.0.1" },
        { remoteAddress: "127.0.0.1" },
      ),
    ).toBe(true);
    expect(
      post(
        { origin: "http://ginkgo.beidoo.asia", host: "127.0.0.1" },
        { remoteAddress: "::ffff:127.0.0.1" },
      ),
    ).toBe(true);
  });

  it("真正的跨站 POST 仍然拒绝", () => {
    expect(
      post(
        { origin: "http://evil.example", host: "127.0.0.1" },
        { publicBaseUrl: "http://ginkgo.beidoo.asia", remoteAddress: "127.0.0.1" },
      ),
    ).toBe(false);
  });

  it("非法 Origin 与非本机来源拒绝", () => {
    expect(post({ origin: "not-a-url", host: "127.0.0.1" })).toBe(false);
    expect(
      post({ origin: "http://ginkgo.beidoo.asia", host: "127.0.0.1" }, { remoteAddress: "203.0.113.9" }),
    ).toBe(false);
  });
});
