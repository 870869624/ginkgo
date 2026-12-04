/**
 * 团队账号密码：使用 Node 自带 scrypt，不引入第三方加密库。
 * 存储格式：scrypt$N$r$p$salt(base64url)$hash(base64url)
 */
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const N = 16_384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

export function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { N, r: R, p: P }).then((derived) =>
    ["scrypt", N, R, P, salt.toString("base64url"), derived.toString("base64url")].join("$"),
  );
}

export function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return Promise.resolve(false);
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return Promise.resolve(false);
  const [, n, r, p, saltText, hashText] = parts;
  const parsed = { N: Number(n), r: Number(r), p: Number(p) };
  if (!Number.isInteger(parsed.N) || !Number.isInteger(parsed.r) || !Number.isInteger(parsed.p)) {
    return Promise.resolve(false);
  }
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltText, "base64url");
    expected = Buffer.from(hashText, "base64url");
  } catch {
    return Promise.resolve(false);
  }
  if (expected.length !== KEY_LENGTH) return Promise.resolve(false);
  return scrypt(password.normalize("NFKC"), salt, expected.length, parsed).then((derived) => {
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  });
}

/** 返回中文提示；通过时返回 null。 */
export function passwordPolicyError(password: string): string | null {
  if (typeof password !== "string") return "密码格式不正确";
  const value = password.normalize("NFKC");
  if (value.length < 8) return "密码至少 8 位";
  if (value.length > 128) return "密码不能超过 128 位";
  if (/^(.)\1+$/.test(value)) return "密码不能全部是同一个字符";
  if (/^\d+$/.test(value)) return "密码不能全部是数字，请加入字母或符号";
  if (/^(?:password|12345678|88888888|qwertyui)$/i.test(value)) return "密码过于常见，请换一个";
  return null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}
