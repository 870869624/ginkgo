import { beforeAll, describe, expect, it, vi } from "vitest";

process.env.ASR_PROVIDER = "whisper";
process.env.ASR_BASE_URL = "https://asr.example-cn.com/v1";
process.env.ASR_API_KEY = "test-key";
process.env.ASR_MODEL = "whisper-large-v3";
process.env.ASR_TIMEOUT_MS = "5000";

let asr: typeof import("./adapters/asr");
let env: typeof import("./_core/env");

beforeAll(async () => {
  asr = await import("./adapters/asr");
  env = await import("./_core/env");
});

describe("配音识别适配", () => {
  it("Whisper 兼容接口直接上传内存音频，并规范化分段结果", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          text: "大家好，今天讲银杏。",
          language: "zh",
          duration: 12.5,
          segments: [{ start: 0, end: 2.3, text: "大家好" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await asr.transcribeAudio({
      audioBuffer: Buffer.from("fake-mp3"),
      mime: "audio/mpeg",
      language: "zh",
    });

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.text).toContain("银杏");
    expect(result.segments[0]).toMatchObject({ start: 0, end: 2.3, text: "大家好", no_speech_prob: 0 });

    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://asr.example-cn.com/v1/audio/transcriptions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3");
    expect(form.get("response_format")).toBe("verbose_json");

    vi.unstubAllGlobals();
    expect(env.ENV.asrProvider).toBe("whisper");
  });

  it("未配置识别服务时返回结构化错误，由业务层降级为基础文案", async () => {
    const baseUrl = env.ENV.asrBaseUrl;
    env.ENV.asrBaseUrl = "";
    const result = await asr.transcribeAudio({ audioBuffer: Buffer.from("x"), mime: "audio/mpeg" });
    env.ENV.asrBaseUrl = baseUrl;
    expect("error" in result).toBe(true);
    if ("error" in result) expect(result.code).toBe("SERVICE_ERROR");
  });

  it("识别服务报错时不抛出、不伪造文本", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad gateway", { status: 502 })),
    );
    const result = await asr.transcribeAudio({ audioBuffer: Buffer.from("x"), mime: "audio/mpeg" });
    expect("error" in result).toBe(true);
    if ("error" in result) {
      expect(result.code).toBe("TRANSCRIPTION_FAILED");
      expect(result).not.toHaveProperty("text");
    }
    vi.unstubAllGlobals();
  });
});
