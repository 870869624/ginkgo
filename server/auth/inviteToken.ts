import { createHash } from "node:crypto";

/** 只保存邀请令牌的摘要；泄露数据库也拿不到可直接使用的链接。 */
export function hashInvite(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isInviteToken(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}
