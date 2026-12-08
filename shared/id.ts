/**
 * 生成 UUID v4，浏览器与服务端共用。
 *
 * 浏览器只在安全上下文（https、localhost、127.0.0.1）里暴露 crypto.randomUUID；
 * 用 http://内网IP:3000 这类地址访问时它是 undefined，上传完视频点保存就会抛
 * "crypto.randomUUID is not a function"。crypto.getRandomValues 不受这条限制，
 * 所以这里在缺少 randomUUID 时自己拼一个符合 v4 规范的 UUID。
 *
 * 服务端直接 import { randomUUID } from "node:crypto" 即可，不需要这个函数。
 */
type RandomSource = {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
};

export function newId(): string {
  const source = (globalThis as { crypto?: RandomSource }).crypto;
  if (source && typeof source.randomUUID === "function") return source.randomUUID();

  const bytes = new Uint8Array(16);
  if (source && typeof source.getRandomValues === "function") source.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);

  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // 版本 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // 变体 10xx
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}