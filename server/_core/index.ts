import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { registerMedia } from "../media";
import { registerUploads } from "../uploadTransport";
import { registerStorageRead } from "../storage/readRoute";
import { assertProductionConfig, ENV } from "./env";
import { setRuntimePort } from "./runtimePort";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

/** 同站部署不需要 CORS；对会改变状态的请求校验 Origin，挡住跨站表单提交。 */
function sameOriginGuard(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();

  const forwardedHost = req.headers["x-forwarded-host"];
  const host = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost || req.headers.host;
  try {
    const parsed = new URL(origin);
    if (host && parsed.host === host) return next();
    if (ENV.publicBaseUrl) {
      const allowed = new URL(ENV.publicBaseUrl);
      if (parsed.host === allowed.host) return next();
    }
  } catch {
    /* 非法 Origin 直接拒绝 */
  }
  return res.status(403).json({ error: "跨站请求已被拒绝" });
}

function securityHeaders(req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (req.protocol === "https" || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

async function startServer() {
  assertProductionConfig();

  const app = express();
  const server = createServer(app);
  app.set("trust proxy", ENV.trustProxy);
  app.disable("x-powered-by");

  app.use(securityHeaders);
  app.use(sameOriginGuard);
  app.use(express.json({ limit: "5mb" }));
  app.use(express.urlencoded({ limit: "5mb", extended: true }));

  app.get("/healthz", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true });
  });

  registerStorageRead(app);
  registerMedia(app);
  registerUploads(app);

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = Number(process.env.PORT) || 3000;
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  setRuntimePort(port);

  server.listen(port, () => {
    console.log(`[Ginkgo 国内版] listening on http://127.0.0.1:${port}`);
    console.log(`[Ginkgo 国内版] storage=${ENV.storageDriver} ai=${ENV.aiProvider} asr=${ENV.asrProvider}`);
    if (!ENV.cookieSecret) console.warn("[Ginkgo 国内版] 警告：SESSION_SECRET 未配置（生产环境会拒绝启动）");
  });
}

startServer().catch((error) => {
  console.error("[Ginkgo 国内版] 启动失败：", error);
  process.exit(1);
});
