// 国内版使用独立的会话 Cookie 名，避免浏览器里残留的旧平台 JWT 干扰。
export const COOKIE_NAME = "ginkgo_session";
export const ONE_YEAR_MS = 1000 * 60 * 60 * 24 * 365;
export const AXIOS_TIMEOUT_MS = 30_000;
export const UNAUTHED_ERR_MSG = "请先登录 (10001)";
export const NOT_ADMIN_ERR_MSG = "你没有此操作权限 (10002)";
