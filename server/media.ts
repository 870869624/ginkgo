import type { Express, Request, Response } from "express";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";
import { TRPCError } from "@trpc/server";
import { sdk } from "./_core/sdk";
import { accessibleAsset } from "./hubAuth";
import { deleteObject, headObject, readObject, storageGetSignedUrl, storagePut } from "./storage";
import { parseRangeHeader } from "./storage/types";
import { transcribeAudio } from "./_core/voiceTranscription";

const run = promisify(execFile);
let transcriptionBusy = false;

export function hasAudibleSignal(log: string) {
  const match = /max_volume:\s*(-?[\d.]+)\s*dB/.exec(log);
  return !!match && Number(match[1]) >= -60;
}

function contentDisposition(mode: string, name: string) {
  if (mode !== "download") return "inline";
  const fallback = `ginkgo-${name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_").slice(0, 120) || "file"}`;
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function serveMedia(req: Request, res: Response, mode: string, headOnly: boolean) {
  const user = await sdk.authenticateRequest(req);
  const a = await accessibleAsset(req.params.id, user);
  const head = await headObject(a.storageKey);
  const range = parseRangeHeader(req.headers.range, head.size);
  if (range === "invalid") {
    res.status(416).set({ "Content-Range": `bytes */${head.size}` }).end();
    return;
  }

  const object = await readObject(a.storageKey, range ?? undefined);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Type", a.mime);
  res.setHeader("Content-Disposition", contentDisposition(mode, a.name));
  res.setHeader("Content-Length", String(object.contentLength));
  if (object.contentRange) {
    res.status(206);
    res.setHeader("Content-Range", object.contentRange);
  }

  if (headOnly) {
    object.stream.destroy();
    res.end();
    return;
  }
  res.on("close", () => object.stream.destroy());
  await pipeline(object.stream, res);
}

export function registerMedia(app: Express) {
  app.get("/api/media/:id/integrity", async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req);
      const a = await accessibleAsset(req.params.id, user);
      const head = await headObject(a.storageKey);
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ id: a.id, size: head.size, expectedSize: a.size, sha256: a.sha256 ?? null });
    } catch {
      if (!res.headersSent) res.status(403).send("请登录并确认有权访问此素材");
    }
  });

  for (const mode of ["preview", "download"] as const) {
    app.get(`/api/media/:id/${mode}`, async (req, res) => {
      try {
        await serveMedia(req, res, mode, false);
      } catch {
        if (!res.headersSent) res.status(403).send("请登录并确认有权访问此素材");
      }
    });
    app.head(`/api/media/:id/${mode}`, async (req, res) => {
      try {
        await serveMedia(req, res, mode, true);
      } catch {
        if (!res.headersSent) res.status(403).send("请登录并确认有权访问此素材");
      }
    });
  }
}

export async function transcribeVideo(storageKey: string, workId: string) {
  if (transcriptionBusy) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "正在处理另一段配音，请稍后点“重新识别”" });
  }
  transcriptionBusy = true;
  let audioKey: string | null = null;
  try {
    // 内部短期签名地址：ffmpeg 直接按需读取，不把整条视频放进内存或临时盘。
    const signed = await storageGetSignedUrl(storageKey, 30 * 60);
    const probe = await run(
      "ffprobe",
      ["-v", "error", "-rw_timeout", "15000000", "-show_entries", "format=duration", "-of", "json", signed],
      { encoding: "utf8", timeout: 25_000, maxBuffer: 1024 * 1024 },
    );
    const duration = Number(JSON.parse(probe.stdout).format?.duration);
    if (!Number.isFinite(duration) || duration > 600) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "视频时长无法确认或超过10分钟，请补充全片字幕或剧情；原片完整保留。",
      });
    }

    const result = await run(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "info", "-nostdin", "-threads", "1",
        "-rw_timeout", "15000000", "-i", signed,
        "-vn", "-af", "volumedetect", "-ac", "1", "-ar", "16000", "-b:a", "48k",
        "-t", "600", "-f", "mp3", "pipe:1",
      ],
      { encoding: "buffer", timeout: 65_000, maxBuffer: 14 * 1024 * 1024 },
    );
    if (result.stdout.length < 1200 || !hasAudibleSignal(result.stderr.toString())) {
      throw new Error("silent or empty audio");
    }

    // 阿里云等厂商的原生录音识别需要可访问的地址；Whisper 兼容接口则直接用内存中的音频。
    const audio = await storagePut(`ginkgo-audio/${workId}/${randomUUID()}.mp3`, result.stdout, "audio/mpeg");
    audioKey = audio.key;
    const response = await transcribeAudio({
      audioBuffer: result.stdout,
      audioUrl: audio.url,
      mime: "audio/mpeg",
      prompt:
        "This is an educational video with Chinese and English dialogue. Accurately transcribe spoken words in their original language. Do not invent speech from silence.",
    });
    if ("error" in response) throw new Error(`transcription failed: ${response.code}`);
    if (response.segments?.length && response.segments.every((s) => s.no_speech_prob > 0.7)) {
      throw new Error("speech confidence too low");
    }
    const text = response.text?.trim();
    if (!text || text.length < 8) throw new Error("no speech");
    return text.slice(0, 30000);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    console.warn("[media] Audio transcription unavailable for work", workId);
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "未能完整识别配音。原视频已保存，请补充本期字幕或剧情后生成文案。",
    });
  } finally {
    if (audioKey) await deleteObject(audioKey).catch(() => {});
    transcriptionBusy = false;
  }
}
