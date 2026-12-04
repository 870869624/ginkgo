import { z } from "zod";
import { eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { works, assets, versions } from "../drizzle/schema";
import { router } from "./_core/trpc";
import { invokeLLM } from "./_core/llm";
import { ENV } from "./_core/env";
import { database, memberProcedure, accessibleWork } from "./hubAuth";
import { transcribeVideo } from "./media";
import { buildPrompt, captionJsonSchema, IPS, type IpId } from "../shared/ipRules";
import { captionResultSchema, identifyJsonSchema, identifyPrompt, identifyResultSchema, mergeIdentification, needsTopicIdentification, normalizeCaption } from "./captionHelpers";
import { assertWorkIdle, nextWorkTime, requireWorkUpdate, snapshotWhere, type WorkSnapshot } from "./workState";
import { ModelJsonResponseError, parseStrictJsonResponse } from "./strictJson";
import { normalizePandaTranscript } from "../shared/pandaTranscript";
import { basicCaption } from "../shared/captionFallback";

const idInput = z.object({ id: z.string().uuid() });
// This selects detailed vs. basic copy, never whether the creator may proceed.
export function hasCaptionSource(w: { notes: string; transcript: string | null }) {
  return (w.notes + (w.transcript ?? "")).replace(/[^a-z0-9\u4e00-\u9fff]/gi, "").length > 0;
}
async function updateSnapshot(w: WorkSnapshot, values: Partial<typeof works.$inferInsert>) {
  const db = await database();
  const [r] = await db.update(works).set({ ...values, updatedAt: nextWorkTime(w) }).where(snapshotWhere(w));
  requireWorkUpdate(r.affectedRows);
}
async function claim(w: WorkSnapshot): Promise<WorkSnapshot> {
  assertWorkIdle(w);
  const updatedAt = nextWorkTime(w);
  const db = await database();
  const [r] = await db.update(works).set({ status: "processing", updatedAt }).where(snapshotWhere(w));
  requireWorkUpdate(r.affectedRows);
  return { ...w, status: "processing", updatedAt };
}
async function release(lock: WorkSnapshot, status: "ready" | "draft") {
  const db = await database();
  await db.update(works).set({ status, updatedAt: nextWorkTime(lock) }).where(snapshotWhere(lock));
}
export const aiRouter = router({
  templates: memberProcedure.query(() => IPS),
  transcribe: memberProcedure.input(idInput).mutation(async ({ ctx, input }) => {
    const w = await accessibleWork(input.id, ctx.user.id, ctx.member.role === "admin");
    assertWorkIdle(w);
    const db = await database();
    if (w.duration && w.duration > 600) {
      await updateSnapshot(w, { status: w.body ? "ready" : "draft", warnings: [] });
      return { transcript: w.transcript };
    }
    const lock = await claim(w);
    try {
      const a = (await db.select().from(assets).where(eq(assets.id, w.videoId)).limit(1))[0];
      if (!a) throw new Error("missing media");
      const transcript = await transcribeVideo(a.storageKey, w.id);
      await updateSnapshot(lock, { transcript, status: w.body ? "ready" : "draft", warnings: [] });
      return { transcript };
    } catch (error) {
      if (error instanceof TRPCError && error.code === "CONFLICT") throw error;
      await updateSnapshot(lock, { status: w.body ? "ready" : "draft", warnings: [] });
      // Silence or unavailable transcription must not become a plot-entry gate.
      console.warn("[caption] Transcription unavailable; continue with basic copy", input.id);
      return { transcript: w.transcript };
    }
  }),
  identify: memberProcedure.input(idInput).mutation(async ({ ctx, input }): Promise<{ topic: string; episode: number | null }> => {
    const w = await accessibleWork(input.id, ctx.user.id, ctx.member.role === "admin");
    assertWorkIdle(w);
    if (!needsTopicIdentification(w.topic) && w.episode !== null) return { topic: w.topic, episode: w.episode };
    const text = `${w.notes}\n${w.transcript ?? ""}`;
    if (text.replace(/[^a-z0-9\u4e00-\u9fff]/gi, "").length < 4) {
      await updateSnapshot(w, { status: w.body ? "ready" : "draft", warnings: [] });
      return { topic: w.topic, episode: w.episode };
    }
    const lock = await claim(w);
    try {
      const response = await invokeLLM({
        model: ENV.aiModel || "gpt-6-luna", max_tokens: 600,
        messages: [
          { role: "system", content: identifyPrompt },
          { role: "user", content: JSON.stringify({ ip: w.ip, extractTopic: needsTopicIdentification(w.topic), extractEpisode: w.episode === null, creatorNotes: w.notes, transcript: w.ip === "panda" && w.transcript ? normalizePandaTranscript(w.transcript) : w.transcript }) },
        ],
        response_format: { type: "json_schema", json_schema: { name: "work_metadata", strict: true, schema: identifyJsonSchema } },
      });
      const result = parseStrictJsonResponse(response, identifyResultSchema);
      const metadata = result.hasEvidence ? mergeIdentification(w, result) : { topic: w.topic, episode: w.episode };
      await updateSnapshot(lock, { ...metadata, status: w.body ? "ready" : "draft", warnings: [] });
      return { topic: metadata.topic, episode: metadata.episode };
    } catch (error) {
      await release(lock, w.body ? "ready" : "draft");
      if (error instanceof TRPCError) throw error;
      console.warn("[caption] Identification failed", error instanceof ModelJsonResponseError ? `${error.name}: ${error.code}` : error instanceof Error ? error.name : "Unknown error");
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "主题识别暂未完成，可直接继续生成文案。" });
    }
  }),
  generate: memberProcedure.input(z.object({ id: z.string().uuid(), overwrite: z.boolean().default(false), revision: z.number().int().optional() })).mutation(async ({ ctx, input }) => {
    const w = await accessibleWork(input.id, ctx.user.id, ctx.member.role === "admin");
    const db = await database();
    assertWorkIdle(w);
    if (input.revision !== undefined && input.revision !== w.revision) throw new TRPCError({ code: "CONFLICT", message: "版本已变化，请刷新后再试" });
    if (w.body && !input.overwrite) throw new TRPCError({ code: "CONFLICT", message: "当前已有文案。请确认重新生成；旧版会保留在版本记录。" });
    const lock = await claim(w);
    try {
      let result: z.infer<typeof captionResultSchema>;
      if (hasCaptionSource(w)) {
        const response = await invokeLLM({
          model: ENV.aiModel || "gpt-6-luna", max_tokens: 2200,
          messages: [{ role: "system", content: buildPrompt(w) }, { role: "user", content: JSON.stringify({ episode: w.episode, topic: w.topic, scene: w.scene, platform: w.platform, creatorNotes: w.notes, transcript: w.ip === "panda" && w.transcript ? normalizePandaTranscript(w.transcript) : w.transcript }) }],
          response_format: { type: "json_schema", json_schema: { name: "ip_caption", strict: true, schema: captionJsonSchema } },
        });
        const parsed = parseStrictJsonResponse(response, captionResultSchema);
        result = parsed.needsInfo ? basicCaption(w) : parsed;
      } else {
        result = basicCaption(w);
      }
      if (!result.title.trim() || !result.body.trim()) throw new Error("missing caption");
      const { title, body, tags } = normalizeCaption(w, result);
      const revision = w.revision + 1;
      await db.transaction(async tx => {
        const [r] = await tx.update(works).set({ title, body, tags, summary: result.summary, warnings: result.warnings, status: "ready", revision, skillVersion: IPS[w.ip as IpId].version, updatedAt: nextWorkTime(lock) }).where(snapshotWhere(lock));
        requireWorkUpdate(r.affectedRows);
        await tx.insert(versions).values({ workId: w.id, revision, authorId: ctx.user.id, source: "ai", title, body, tags, createdAt: Date.now() });
      });
      return { needsInfo: false, warnings: result.warnings };
    } catch (error) {
      await release(lock, w.body ? "ready" : "draft");
      if (error instanceof TRPCError) throw error;
      console.warn("[caption] Generation failed for work", w.id, error instanceof Error ? error.name + ": " + error.message.slice(0, 240) : "Unknown error");
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "文案服务暂不可用，原片和已有文案均已保留，可重试或直接编辑。" });
    }
  }),
});
