import { randomUUID } from "node:crypto";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { assets } from "../drizzle/schema";
import { router } from "./_core/trpc";
import { memberProcedure, database } from "./hubAuth";
import { hashObject, headObject, readObject } from "./storage";
import { assembleAsset } from "./uploadTransport";

export const MAX_VIDEO = 500 * 1024 * 1024;
export const MAX_COVER = 15 * 1024 * 1024;

export function validateUpload(kind: string, mime: string, size: number) {
  const types = kind === "video" ? ["video/mp4", "video/quicktime", "video/webm"] : ["image/jpeg", "image/png", "image/webp"];
  if (!types.includes(mime)) throw new TRPCError({ code: "BAD_REQUEST", message: "视频支持MP4、MOV、WebM；封面支持JPG、PNG、WebP" });
  if (!Number.isSafeInteger(size) || size <= 0 || size > (kind === "video" ? MAX_VIDEO : MAX_COVER)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: kind === "video" ? "视频最大500MB" : "封面最大15MB" });
  }
}

export function matchesSignature(bytes: Uint8Array, mime: string) {
  const s = Buffer.from(bytes);
  if (mime === "image/jpeg") return s[0] === 255 && s[1] === 216 && s[2] === 255;
  if (mime === "image/png") return s.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mime === "image/webp") return s.toString("ascii", 0, 4) === "RIFF" && s.toString("ascii", 8, 12) === "WEBP";
  if (mime === "video/webm") return s.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]));
  return ["ftyp", "mdat", "moov", "wide", "free"].includes(s.toString("ascii", 4, 8));
}

export const assetRouter = router({
  begin: memberProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        mime: z.string().max(128),
        size: z.number().int().positive(),
        kind: z.enum(["video", "cover"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      validateUpload(input.kind, input.mime, input.size);
      const db = await database();
      const id = randomUUID();
      const ext =
        input.mime === "image/jpeg" ? "jpg"
        : input.mime === "image/png" ? "png"
        : input.mime === "image/webp" ? "webp"
        : input.mime === "video/webm" ? "webm"
        : input.mime === "video/quicktime" ? "mov"
        : "mp4";
      const key = `ginkgo-private/${ctx.user.id}/${id}.${ext}`;
      await db.insert(assets).values({ id, ownerId: ctx.user.id, storageKey: key, ...input, createdAt: Date.now() });
      return { id, uploadUrl: `/api/uploads/${id}` };
    }),

  complete: memberProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const a = (
      await db
        .select()
        .from(assets)
        .where(and(eq(assets.id, input.id), eq(assets.ownerId, ctx.user.id)))
        .limit(1)
    )[0];
    if (!a || a.createdAt < Date.now() - 24 * 3600000) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "上传记录不存在或已过期" });
    }
    if (a.status === "ready") return { id: a.id };

    try {
      await assembleAsset(a);
    } catch {
      throw new TRPCError({ code: "BAD_REQUEST", message: "分片合并未完成，请重新上传。原有作品不受影响。" });
    }

    const head = await headObject(a.storageKey);
    if (head.size !== a.size) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "文件未上传完整，请重试" });
    }

    const first = await readObject(a.storageKey, { start: 0, end: Math.min(31, a.size - 1) });
    let value: Buffer | undefined;
    try {
      for await (const chunk of first.stream) {
        value = chunk as Buffer;
        break;
      }
    } finally {
      first.stream.destroy();
    }
    if (!value || !matchesSignature(value, a.mime)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "文件大小或实际格式不匹配，请换用原始视频/图片" });
    }

    // 按存储对象的真实字节计算校验值，迁移/下载后可逐条核对。
    const sha256 = await hashObject(a.storageKey);
    await db.update(assets).set({ status: "ready", sha256 }).where(eq(assets.id, a.id));
    return { id: a.id, size: a.size, sha256 };
  }),
});
