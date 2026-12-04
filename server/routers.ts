import { systemRouter } from "./_core/systemRouter";
import { router } from "./_core/trpc";
import { authRouter } from "./authRouter";
import { teamRouter } from "./teamRouter";
import { workRouter } from "./workRouter";
import { assetRouter } from "./assetRouter";
import { aiRouter } from "./aiRouter";

export const appRouter = router({
  system: systemRouter,
  auth: authRouter,
  team: teamRouter,
  works: workRouter,
  assets: assetRouter,
  ai: aiRouter,
});
export type AppRouter = typeof appRouter;
