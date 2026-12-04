import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { ForbiddenError, HttpError, UnauthorizedError } from "../shared/_core/errors";
import { uploadAuthStatus } from "./uploadTransport";
import { UploadAuthError, isAuthStatus, shouldRetryUpload } from "../client/src/lib/hub";

describe("上传鉴权错误映射", () => {
  it("SDK 的 HttpError 401/403 不再落成 400", () => {
    expect(uploadAuthStatus(UnauthorizedError("登录状态无效或已过期"))).toBe(401);
    expect(uploadAuthStatus(ForbiddenError("账号不存在或已停用"))).toBe(403);
    expect(uploadAuthStatus(new HttpError(500, "boom"))).toBeNull();
  });

  it("tRPC 鉴权错误映射为 401/403", () => {
    expect(uploadAuthStatus(new TRPCError({ code: "UNAUTHORIZED" }))).toBe(401);
    expect(uploadAuthStatus(new TRPCError({ code: "FORBIDDEN" }))).toBe(403);
    expect(uploadAuthStatus(new TRPCError({ code: "BAD_REQUEST" }))).toBeNull();
  });

  it("前端遇到 401/403 停止重试，网络错误仍保留重试", () => {
    expect(isAuthStatus(401)).toBe(true);
    expect(isAuthStatus(403)).toBe(true);
    expect(isAuthStatus(500)).toBe(false);
    expect(shouldRetryUpload(new UploadAuthError(401, "登录已过期，请重新登录后继续上传"))).toBe(false);
    expect(shouldRetryUpload(new UploadAuthError(403, "登录状态无效，请重新登录后继续上传"))).toBe(false);
    expect(shouldRetryUpload(new Error("上传连接中断，请重试"))).toBe(true);
  });
});
