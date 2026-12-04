/**
 * 配音识别适配器。
 *
 * - whisper：OpenAI 兼容的 /audio/transcriptions 接口（国内多家厂商提供，
 *   例如硅基流动等），直接上传内存中的 MP3，不需要公网可访问的音频地址。
 * - dashscope：阿里云百炼录音文件识别（异步任务），需要可被其服务端访问的音频 URL。
 * - off：不接入识别；此时工作台仍会生成可编辑的基础文案，不设补剧情门槛。
 *
 * 具体模型名、地址、参数以所选厂商的真实文档为准；本文件只实现标准的
 * verbose_json / 异步任务两种常见响应。
 */
import { ENV } from "../../_core/env";

export type TranscribeOptions = {
  audioUrl?: string;
  audioBuffer?: Buffer;
  mime?: string;
  language?: string;
  prompt?: string;
};

export type WhisperSegment = {
  id: number;
  seek: number;
  start: number;
  end: number;
  text: string;
  tokens: number[];
  temperature: number;
  avg_logprob: number;
  compression_ratio: number;
  no_speech_prob: number;
};

export type WhisperResponse = {
  task: "transcribe";
  language: string;
  duration: number;
  text: string;
  segments: WhisperSegment[];
};

export type TranscriptionResponse = WhisperResponse;

export type TranscriptionError = {
  error: string;
  code: "FILE_TOO_LARGE" | "INVALID_FORMAT" | "TRANSCRIPTION_FAILED" | "UPLOAD_FAILED" | "SERVICE_ERROR";
  details?: string;
};

function normalizeSegments(raw: unknown): WhisperSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
    .map((item, index) => ({
      id: Number(item.id ?? index),
      seek: Number(item.seek ?? 0),
      start: Number(item.start ?? 0),
      end: Number(item.end ?? 0),
      text: String(item.text ?? ""),
      tokens: Array.isArray(item.tokens) ? (item.tokens as number[]) : [],
      temperature: Number(item.temperature ?? 0),
      avg_logprob: Number(item.avg_logprob ?? 0),
      compression_ratio: Number(item.compression_ratio ?? 1),
      no_speech_prob: Number(item.no_speech_prob ?? 0),
    }));
}

function failure(message: string, code: TranscriptionError["code"] = "SERVICE_ERROR", details?: string): TranscriptionError {
  return { error: message, code, details };
}

async function loadAudio(options: TranscribeOptions): Promise<{ buffer: Buffer; mime: string } | TranscriptionError> {
  if (options.audioBuffer?.length) {
    return { buffer: options.audioBuffer, mime: options.mime || "audio/mpeg" };
  }
  if (!options.audioUrl) return failure("没有可识别的音频内容", "INVALID_FORMAT");
  try {
    const response = await fetch(options.audioUrl);
    if (!response.ok) return failure("音频下载失败", "UPLOAD_FAILED", `HTTP ${response.status}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 16 * 1024 * 1024) return failure("音频超过 16MB 限制", "FILE_TOO_LARGE");
    return { buffer, mime: response.headers.get("content-type") || "audio/mpeg" };
  } catch (error) {
    return failure("音频下载失败", "UPLOAD_FAILED", String(error));
  }
}

async function transcribeWhisper(options: TranscribeOptions): Promise<TranscriptionResponse | TranscriptionError> {
  if (!ENV.asrBaseUrl || !ENV.asrApiKey || !ENV.asrModel) {
    return failure("语音识别服务未配置", "SERVICE_ERROR", "需要 ASR_BASE_URL / ASR_API_KEY / ASR_MODEL");
  }
  const audio = await loadAudio(options);
  if ("error" in audio) return audio;

  const form = new FormData();
  const extension = audio.mime.includes("wav") ? "wav" : audio.mime.includes("mp4") ? "m4a" : "mp3";
  form.append("file", new Blob([new Uint8Array(audio.buffer)], { type: audio.mime }), `audio.${extension}`);
  form.append("model", ENV.asrModel);
  form.append("response_format", "verbose_json");
  form.append(
    "prompt",
    options.prompt ||
      (options.language
        ? `Transcribe the user's voice to text. Language: ${options.language}`
        : "Transcribe the user's voice to text"),
  );

  try {
    const response = await fetch(`${ENV.asrBaseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${ENV.asrApiKey}`, "Accept-Encoding": "identity" },
      body: form,
      signal: AbortSignal.timeout(ENV.asrTimeoutMs),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return failure("语音识别请求失败", "TRANSCRIPTION_FAILED", `${response.status} ${text.slice(0, 300)}`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    const text = typeof data.text === "string" ? data.text : "";
    if (!text.trim()) return failure("语音识别返回为空", "SERVICE_ERROR");
    return {
      task: "transcribe",
      language: String(data.language ?? options.language ?? ENV.asrLanguage),
      duration: Number(data.duration ?? 0),
      text,
      segments: normalizeSegments(data.segments),
    };
  } catch (error) {
    return failure("语音识别服务异常", "SERVICE_ERROR", String(error));
  }
}

async function transcribeDashscope(options: TranscribeOptions): Promise<TranscriptionResponse | TranscriptionError> {
  if (!ENV.asrApiKey || !ENV.asrModel) {
    return failure("语音识别服务未配置", "SERVICE_ERROR", "需要 ASR_API_KEY / ASR_MODEL");
  }
  if (!options.audioUrl) {
    return failure("该识别服务需要可公网访问的音频地址", "UPLOAD_FAILED", "请配置 PUBLIC_BASE_URL");
  }
  const base = ENV.asrBaseUrl || "https://dashscope.aliyuncs.com";
  const headers = {
    authorization: `Bearer ${ENV.asrApiKey}`,
    "content-type": "application/json",
    "X-DashScope-Async": "enable",
  };

  try {
    const create = await fetch(`${base}/api/v1/services/audio/asr/transcription`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: ENV.asrModel,
        input: { file_urls: [options.audioUrl] },
        parameters: { language_hints: [options.language || ENV.asrLanguage] },
      }),
      signal: AbortSignal.timeout(ENV.asrTimeoutMs),
    });
    if (!create.ok) {
      const text = await create.text().catch(() => "");
      return failure("语音识别任务创建失败", "TRANSCRIPTION_FAILED", `${create.status} ${text.slice(0, 300)}`);
    }
    const created = (await create.json()) as { output?: { task_id?: string } };
    const taskId = created.output?.task_id;
    if (!taskId) return failure("语音识别任务未返回 task_id", "SERVICE_ERROR");

    const deadline = Date.now() + ENV.asrTimeoutMs;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const statusResponse = await fetch(`${base}/api/v1/tasks/${taskId}`, {
        headers: { authorization: `Bearer ${ENV.asrApiKey}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!statusResponse.ok) continue;
      const status = (await statusResponse.json()) as {
        output?: {
          task_status?: string;
          message?: string;
          results?: Array<{ transcription_url?: string }>;
        };
      };
      const state = status.output?.task_status;
      if (state === "FAILED" || state === "CANCELED") {
        return failure("语音识别任务失败", "TRANSCRIPTION_FAILED", status.output?.message);
      }
      if (state !== "SUCCEEDED") continue;

      const transcriptionUrl = status.output?.results?.[0]?.transcription_url;
      if (!transcriptionUrl) return failure("识别结果缺少转写地址", "SERVICE_ERROR");
      const resultResponse = await fetch(transcriptionUrl, { signal: AbortSignal.timeout(30_000) });
      if (!resultResponse.ok) return failure("转写结果下载失败", "TRANSCRIPTION_FAILED");
      const result = (await resultResponse.json()) as {
        transcripts?: Array<{ text?: string; sentences?: Array<{ text?: string }> }>;
      };
      const transcript = result.transcripts?.[0];
      const text = transcript?.text
        || (transcript?.sentences ?? []).map((sentence) => sentence.text ?? "").join("");
      if (!text.trim()) return failure("语音识别返回为空", "SERVICE_ERROR");
      return {
        task: "transcribe",
        language: options.language || ENV.asrLanguage,
        duration: 0,
        text,
        segments: [],
      };
    }
    return failure("语音识别超时", "TRANSCRIPTION_FAILED");
  } catch (error) {
    return failure("语音识别服务异常", "SERVICE_ERROR", String(error));
  }
}

export async function transcribeAudio(
  options: TranscribeOptions,
): Promise<TranscriptionResponse | TranscriptionError> {
  if (ENV.asrProvider === "whisper") return transcribeWhisper(options);
  if (ENV.asrProvider === "dashscope") return transcribeDashscope(options);
  return failure("当前未启用配音识别，将直接生成基础文案", "SERVICE_ERROR", `ASR_PROVIDER=${ENV.asrProvider}`);
}
