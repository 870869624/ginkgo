/**
 * 国内独立部署版的服务端配置。
 *
 * 原则：所有外部服务（模型、语音识别、对象存储、数据库）都通过环境变量注入，
 * 不在代码里保留任何 Manus / Forge / 海外服务的默认地址。缺失配置时给出
 * 明确的错误信息，避免"看起来能启动、实际悄悄调用了旧平台"。
 */

const bool = (value: string | undefined, fallback = false) => {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
};

const int = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const stripSlash = (value: string) => value.replace(/\/+$/, "");

const isProduction = process.env.NODE_ENV === "production";

/** 开发环境允许没有密钥，但每次启动都提示；生产环境必须显式配置。 */
const devSessionSecret = "ginkgo-dev-session-secret-do-not-use-in-production";

export const ENV = {
  isProduction,
  // 运行
  port: int(process.env.PORT, 3000),
  publicBaseUrl: stripSlash(process.env.PUBLIC_BASE_URL ?? ""),
  trustProxy: process.env.TRUST_PROXY ?? "loopback",

  // 数据库
  databaseUrl: process.env.DATABASE_URL ?? "",

  // 登录会话
  cookieSecret: process.env.SESSION_SECRET || (isProduction ? "" : devSessionSecret),
  sessionMaxAgeDays: int(process.env.SESSION_MAX_AGE_DAYS, 30),
  cookieSecure: process.env.COOKIE_SECURE ? bool(process.env.COOKIE_SECURE) : undefined,

  // 登录防暴力破解
  loginMaxFailures: int(process.env.LOGIN_MAX_FAILURES, 5),
  loginLockMinutes: int(process.env.LOGIN_LOCK_MINUTES, 15),
  loginIpWindowMinutes: int(process.env.LOGIN_IP_WINDOW_MINUTES, 10),
  loginIpMaxAttempts: int(process.env.LOGIN_IP_MAX_ATTEMPTS, 30),

  // 对象存储
  storageDriver: (process.env.STORAGE_DRIVER ?? "local").trim().toLowerCase(),
  storageLocalDir: process.env.STORAGE_LOCAL_DIR ?? "./data/storage",
  s3Endpoint: stripSlash(process.env.S3_ENDPOINT ?? ""),
  s3Region: process.env.S3_REGION ?? "us-east-1",
  s3Bucket: process.env.S3_BUCKET ?? "",
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID ?? "",
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "",
  s3ForcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE, true),
  storageReadTokenTtlSeconds: int(process.env.STORAGE_READ_TOKEN_TTL_SECONDS, 900),

  // 文案模型
  aiProvider: (process.env.AI_PROVIDER ?? "mock").trim().toLowerCase(),
  aiBaseUrl: stripSlash(process.env.AI_BASE_URL ?? ""),
  aiApiKey: process.env.AI_API_KEY ?? "",
  aiModel: process.env.AI_MODEL ?? "",
  aiJsonMode: (process.env.AI_JSON_MODE ?? "auto").trim().toLowerCase(),
  aiTimeoutMs: int(process.env.AI_TIMEOUT_MS, 90_000),

  // 配音识别
  asrProvider: (process.env.ASR_PROVIDER ?? "off").trim().toLowerCase(),
  asrBaseUrl: stripSlash(process.env.ASR_BASE_URL ?? ""),
  asrApiKey: process.env.ASR_API_KEY ?? "",
  asrModel: process.env.ASR_MODEL ?? "",
  asrLanguage: process.env.ASR_LANGUAGE ?? "zh",
  asrTimeoutMs: int(process.env.ASR_TIMEOUT_MS, 120_000),
};

export type StorageDriverName = "local" | "s3";

export function assertProductionConfig() {
  if (!isProduction) return;
  const problems: string[] = [];
  if (!ENV.cookieSecret) problems.push("SESSION_SECRET 未配置（至少 32 个字符）");
  if (ENV.cookieSecret && ENV.cookieSecret.length < 32) problems.push("SESSION_SECRET 少于 32 个字符");
  if (!ENV.databaseUrl) problems.push("DATABASE_URL 未配置");
  if (ENV.storageDriver !== "local" && ENV.storageDriver !== "s3") problems.push("STORAGE_DRIVER 只能是 local 或 s3");
  if (ENV.storageDriver === "s3") {
    if (!ENV.s3Endpoint) problems.push("S3_ENDPOINT 未配置");
    if (!ENV.s3Bucket) problems.push("S3_BUCKET 未配置");
    if (!ENV.s3AccessKeyId || !ENV.s3SecretAccessKey) problems.push("S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY 未配置");
  }
  if (ENV.aiProvider === "openai" && (!ENV.aiBaseUrl || !ENV.aiApiKey || !ENV.aiModel)) {
    problems.push("AI_PROVIDER=openai 时需要 AI_BASE_URL、AI_API_KEY、AI_MODEL");
  }
  if (ENV.asrProvider === "whisper" && (!ENV.asrBaseUrl || !ENV.asrApiKey || !ENV.asrModel)) {
    problems.push("ASR_PROVIDER=whisper 时需要 ASR_BASE_URL、ASR_API_KEY、ASR_MODEL");
  }
  if (ENV.asrProvider === "dashscope" && (!ENV.asrApiKey || !ENV.asrModel)) {
    problems.push("ASR_PROVIDER=dashscope 时需要 ASR_API_KEY、ASR_MODEL");
  }
  if (problems.length) throw new Error(`国内版配置不完整：\n- ${problems.join("\n- ")}`);
}

/** 内部可读地址：ffmpeg / 预览签名链接需要绝对 URL。 */
export function internalBaseUrl() {
  return ENV.publicBaseUrl || `http://127.0.0.1:${ENV.port}`;
}
