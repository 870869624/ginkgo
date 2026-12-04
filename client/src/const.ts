export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

/** 登录页路径；保留 next 参数，登录后回到原页面（例如邀请链接）。 */
export function loginPath(next?: string) {
  const target = next ?? `${window.location.pathname}${window.location.search}`;
  if (target.startsWith("/login")) return "/login";
  return `/login?next=${encodeURIComponent(target)}`;
}

/**
 * 跳转到本站登录页。调用方保持不变（大多在 onClick 中调用）。
 * 不再拼接任何第三方授权地址。
 */
export const startLogin = (next?: string) => {
  window.location.assign(loginPath(next));
};
