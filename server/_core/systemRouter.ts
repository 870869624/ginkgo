import { z } from "zod";
import { publicProcedure, router } from "./trpc";

export const systemRouter = router({
  health: publicProcedure
    .input(z.object({ timestamp: z.number().min(0, "timestamp cannot be negative") }))
    .query(() => ({ ok: true })),

  /** 运维探活：不暴露任何配置或数据。 */
  ready: publicProcedure.query(() => ({ ok: true, service: "ginkgo-content-hub" })),
});
