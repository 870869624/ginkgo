/**
 * 同站请求校验。
 *
 * 背景：会话 Cookie 是 HttpOnly + SameSite=Lax，跨站 POST 不会携带 Cookie，
 * CSRF 的主防线由 Cookie 策略承担。这里只做纵深防御，不应该因为反向代理
 * 改写了 Host 头就误伤正常请求（宝塔等面板的默认反代模板会把 Host 写死成
 * 127.0.0.1，且不传 X-Forwarded-Host）。
 */

export interface SameOriginInput {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  /** req.socket.remoteAddress，用于判断请求是否由本机反向代理转发 */
  remoteAddress?: string;
  /** 服务端可信配置，优先级高于任何请求头 */
  publicBaseUrl?: string;
}

/** 规范化 Host：取转发链第一跳、去掉默认端口、统一大小写。 */
function normalizeHost(value: string | string[] | undefined): string | null {
  if (!value) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw.split(",")[0]?.trim();
  if (!first) return null;
  try {
    // PUBLIC_BASE_URL 自带协议；请求头里的 Host 没有协议，需要补一个
    const url = /^[a-z][a-z\d+.-]*:\/\//i.test(first) ? new URL(first) : new URL(`http://${first}`);
    return url.host.toLowerCase();
  } catch {
    return first.toLowerCase();
  }
}

function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  try {
    const hostname = new URL(`http://${host}`).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "::1" || hostname === "[::1]" || hostname.startsWith("127.");
  } catch {
    return false;
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  // Node 在双栈环境下会返回 ::ffff:127.0.0.1
  const normalized = address.replace(/^::ffff:/, "").toLowerCase();
  return normalized === "::1" || normalized === "127.0.0.1" || normalized.startsWith("127.");
}

export function isSameOriginRequest(input: SameOriginInput): boolean {
  const { method, headers, remoteAddress, publicBaseUrl } = input;

  // 读取/预检请求无副作用，不需要校验
  if (["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) return true;

  const origin = headers.origin;
  // 非浏览器客户端（curl、服务端脚本）不带 Origin，由会话 Cookie 鉴权
  if (!origin) return true;
  if (Array.isArray(origin)) return false;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const originHost = parsed.host.toLowerCase();

  // 服务端配置 > 转发头 > Host，全部作为可信来源候选
  const allowed: string[] = [];
  const push = (value: string | string[] | undefined) => {
    const host = normalizeHost(value);
    if (host && !allowed.includes(host)) allowed.push(host);
  };
  push(publicBaseUrl);
  push(headers["x-forwarded-host"]);
  push(headers.host);
  if (allowed.includes(originHost)) return true;

  // 反向代理场景：服务端可见的 Host 全是回环地址，且请求确实来自本机代理。
  // 此时 Host 无法代表外部域名（宝塔默认把 Host 写成 127.0.0.1），
  // CSRF 由 SameSite=Lax Cookie 兜底，不再因 Host 被改写而拒绝正常请求。
  if (allowed.length > 0 && allowed.every(isLoopbackHost) && isLoopbackAddress(remoteAddress)) {
    return true;
  }

  return false;
}
