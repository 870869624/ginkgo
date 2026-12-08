/**
 * 国内文案模型适配器。
 *
 * 默认走 "OpenAI 兼容" 的 /chat/completions 协议：阿里云百炼、火山方舟、
 * DeepSeek、Moonshot、智谱等国内厂商都提供该兼容接口，只是模型名与
 * 结构化输出的支持程度不同。因此 JSON 输出有三种模式：
 *   - json_schema：厂商原生支持 JSON Schema（最严格）
 *   - json_object：只支持 JSON 对象模式，Schema 写进提示词
 *   - prompt：完全不支持 response_format，只靠提示词约束
 * AI_JSON_MODE=auto 时会先试 json_schema，被 400/422 拒绝后自动降级。
 *
 * AI_PROVIDER=mock 仅用于本地联调：它不会编造视频内容，而是返回
 * needsInfo=true，让业务层直接产出可编辑的基础文案，且不产生任何付费调用。
 */
import { ENV } from "../../_core/env";
import { randomUUID } from "node:crypto";
import type {
  InvokeParams,
  InvokeResult,
  JsonSchema,
  Message,
  ModelsResponse,
  ToolChoice,
} from "./types";

export type JsonMode = "json_schema" | "json_object" | "prompt";

const RETRY_MAX = 4;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 30_000;

class ChatHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`LLM HTTP ${status}: ${body.slice(0, 400)}`);
    this.name = "ChatHttpError";
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function backoffDelay(attempt: number) {
  const cap = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
  return Math.floor(cap / 2 + Math.random() * (cap / 2));
}

function shouldRetry(error: unknown): boolean {
  if (error instanceof ChatHttpError) return error.status === 429 || error.status >= 500;
  return true;
}

function schemaFrom(params: InvokeParams): JsonSchema | undefined {
  if (params.response_format?.type === "json_schema") return params.response_format.json_schema;
  if (params.responseFormat?.type === "json_schema") return params.responseFormat.json_schema;
  return params.outputSchema || params.output_schema;
}

function normalizeToolChoice(choice: InvokeParams["toolChoice"] | InvokeParams["tool_choice"], tools?: InvokeParams["tools"]): ToolChoice | undefined {
  if (!choice) return undefined;
  if (choice === "required") {
    if (!tools?.length) throw new Error("tool_choice=required 但没有配置工具");
    if (tools.length > 1) throw new Error("tool_choice=required 需要唯一工具");
    return { type: "function", function: { name: tools[0]!.function.name } };
  }
  if (typeof choice === "object" && "name" in choice) {
    return { type: "function", function: { name: choice.name } };
  }
  return choice;
}

function instructionFor(schema: JsonSchema) {
  return `\n\n只输出一个 JSON 对象，不要 Markdown 代码块、不要前后解释。JSON Schema 名称：${schema.name}。必须严格符合以下 Schema（不得增加字段、不得省略必填字段）：\n${JSON.stringify(schema.schema)}`;
}

function appendInstruction(messages: Message[], instruction: string): Message[] {
  const firstSystem = messages.findIndex((message) => message.role === "system");
  if (firstSystem >= 0) {
    const target = messages[firstSystem]!;
    const existing = Array.isArray(target.content)
      ? target.content.map((part) => (typeof part === "string" ? part : part.type === "text" ? part.text : "")).join("")
      : String(target.content);
    return messages.map((message, index) =>
      index === firstSystem ? { ...target, content: `${existing}${instruction}` } : message,
    );
  }
  return [{ role: "system", content: instruction.trimStart() }, ...messages];
}

function normalizeContentPart(part: unknown): unknown {
  return part;
}

function normalizeMessages(messages: Message[]) {
  return messages.map((message) => {
    const { role, name, tool_call_id } = message;
    const raw = message.content;

    if (role === "tool" || role === "function") {
      const content = Array.isArray(raw)
        ? raw.map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join("\n")
        : typeof raw === "string"
          ? raw
          : JSON.stringify(raw);
      return { role, name, tool_call_id, content };
    }

    if (typeof raw === "string") return { role, name, content: raw };

    if (Array.isArray(raw)) {
      if (raw.length === 1 && raw[0] && typeof raw[0] !== "string" && raw[0].type === "text") {
        return { role, name, content: raw[0].text };
      }
      return { role, name, content: raw.map(normalizeContentPart) };
    }

    if (raw.type === "text") return { role, name, content: raw.text };
    return { role, name, content: [raw] };
  });
}

export function buildChatPayload(
  params: InvokeParams,
  options: { model: string; jsonMode: JsonMode },
): Record<string, unknown> {
  const schema = schemaFrom(params);
  let messages = params.messages;

  const payload: Record<string, unknown> = {
    model: options.model,
    messages: normalizeMessages(messages),
  };

  if (params.tools?.length) payload.tools = params.tools;
  const toolChoice = normalizeToolChoice(params.toolChoice || params.tool_choice, params.tools);
  if (toolChoice) payload.tool_choice = toolChoice;

  const maxTokens = params.max_tokens ?? params.maxTokens;
  if (typeof maxTokens === "number") payload.max_tokens = maxTokens;

  const explicit = params.response_format || params.responseFormat;
  if (schema) {
    if (options.jsonMode === "json_schema") {
      payload.response_format = {
        type: "json_schema",
        json_schema: {
          name: schema.name,
          schema: schema.schema,
          ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
        },
      };
    } else if (options.jsonMode === "json_object") {
      payload.response_format = { type: "json_object" };
      messages = appendInstruction(messages, instructionFor(schema));
      payload.messages = normalizeMessages(messages);
    } else {
      messages = appendInstruction(messages, instructionFor(schema));
      payload.messages = normalizeMessages(messages);
    }
  } else if (explicit?.type === "json_object") {
    payload.response_format = { type: "json_object" };
  } else if (explicit?.type === "text") {
    payload.response_format = { type: "text" };
  }

  return payload;
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return "";
}

export function normalizeChatResponse(raw: unknown, fallbackModel: string): InvokeResult {
  const data = (raw ?? {}) as Record<string, unknown>;
  const choicesRaw = Array.isArray(data.choices) ? data.choices : [];
  const choices = choicesRaw.map((choice, index) => {
    const item = (choice ?? {}) as Record<string, unknown>;
    const message = (item.message ?? {}) as Record<string, unknown>;
    return {
      index: Number(item.index ?? index),
      message: {
        role: (message.role as InvokeResult["choices"][number]["message"]["role"]) ?? "assistant",
        content: typeof message.content === "string" ? message.content : contentToText(message.content),
      },
      finish_reason: typeof item.finish_reason === "string" ? item.finish_reason : null,
    };
  });
  return {
    id: String(data.id ?? randomUUID()),
    created: Number(data.created ?? Math.floor(Date.now() / 1000)),
    model: String(data.model ?? fallbackModel),
    choices,
    usage: (data.usage as InvokeResult["usage"]) ?? undefined,
  };
}

function mockResult(params: InvokeParams): InvokeResult {
  const schema = schemaFrom(params);
  const name = schema?.name ?? "";
  const payload =
    name === "work_metadata"
      ? { topic: null, episode: null, scene: null, hasEvidence: false }
      : { title: "", body: "", tags: [], summary: "基础文案（mock 模式未调用真实模型）", needsInfo: true, warnings: [] };
  return {
    id: "mock",
    created: Math.floor(Date.now() / 1000),
    model: "mock",
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(payload) }, finish_reason: "stop" }],
  };
}

let mockNoticeShown = false;

async function requestOnce(payload: Record<string, unknown>): Promise<unknown> {
  const url = `${ENV.aiBaseUrl}/chat/completions`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${ENV.aiApiKey}` },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(ENV.aiTimeoutMs),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new ChatHttpError(response.status, body);
  }
  return response.json();
}

async function requestWithRetry(payload: Record<string, unknown>): Promise<unknown> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_MAX; attempt++) {
    try {
      return await requestOnce(payload);
    } catch (error) {
      lastError = error;
      if (attempt === RETRY_MAX || !shouldRetry(error)) break;
      console.warn(`[AI] retry ${attempt + 1}/${RETRY_MAX}`, error instanceof ChatHttpError ? error.status : (error as Error).name);
      await sleep(backoffDelay(attempt));
    }
  }
  throw lastError;
}

function looksLikeSchemaRejection(error: unknown) {
  if (!(error instanceof ChatHttpError)) return false;
  if (![400, 404, 422].includes(error.status)) return false;
  return /response_format|json_schema|json schema|unknown field|invalid parameter/i.test(error.body);
}

/**
 * 推理型模型（星辰 xing4.1、DeepSeek-R1 一类）先输出看不到的思考内容，
 * 思考同样占用 max_tokens。预算偏小时正文会被整段挤掉，表现为
 * finish_reason=length 或内容为空 —— 不是模型答错，而是预算不够。
 * 这里抬预算重试一次，避免业务层收到空文案。
 */
const REASONING_RETRY_MAX_TOKENS = 16_000;

function burnedByReasoning(result: InvokeResult): boolean {
  const choice = result.choices?.[0];
  if (!choice) return true;
  if (choice.finish_reason === "length") return true;
  const content = choice.message?.content;
  return !(typeof content === "string" ? content.trim() : content?.length);
}

function escalateBudget(payload: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof payload.max_tokens !== "number") return null;
  const current = payload.max_tokens;
  const next = Math.min(Math.max(current * 4, 3_000), REASONING_RETRY_MAX_TOKENS);
  if (next <= current) return null;
  return { ...payload, max_tokens: next };
}

async function callLLM(payload: Record<string, unknown>, model: string): Promise<InvokeResult> {
  let result = normalizeChatResponse(await requestWithRetry(payload), model);
  if (!burnedByReasoning(result)) return result;
  const retryPayload = escalateBudget(payload);
  if (!retryPayload) return result;
  console.warn(`[AI] 输出被思考内容挤占（max_tokens=${String(payload.max_tokens)}），提升到 ${String(retryPayload.max_tokens)} 重试一次`);
  result = normalizeChatResponse(await requestWithRetry(retryPayload), model);
  return result;
}

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  if (ENV.aiProvider === "mock") {
    if (!mockNoticeShown) {
      console.warn("[AI] AI_PROVIDER=mock：仅用于本地联调，不会调用真实模型，也不会编造视频内容。");
      mockNoticeShown = true;
    }
    return mockResult(params);
  }

  if (!ENV.aiBaseUrl || !ENV.aiApiKey || !ENV.aiModel) {
    throw new Error("文案模型未配置：需要 AI_BASE_URL、AI_API_KEY、AI_MODEL");
  }

  const configured = (ENV.aiJsonMode as JsonMode | "auto") || "auto";
  const mode: JsonMode = configured === "auto" ? "json_schema" : configured;
  // 兼容旧参数：历史调用传入的占位模型名不应发给国内厂商。
  const model = ENV.aiModel || params.model || "";

  let payload = buildChatPayload(params, { model, jsonMode: mode });
  try {
    return await callLLM(payload, model);
  } catch (error) {
    if (configured === "auto" && looksLikeSchemaRejection(error)) {
      console.warn("[AI] 厂商不支持 json_schema，自动降级为提示词约束");
      payload = buildChatPayload(params, { model, jsonMode: "prompt" });
      return await callLLM(payload, model);
    }
    throw error;
  }
}

export async function listLLMModels(): Promise<ModelsResponse> {
  if (!ENV.aiBaseUrl || !ENV.aiApiKey) throw new Error("文案模型未配置");
  const response = await fetch(`${ENV.aiBaseUrl}/models`, {
    headers: { authorization: `Bearer ${ENV.aiApiKey}` },
    signal: AbortSignal.timeout(ENV.aiTimeoutMs),
  });
  if (!response.ok) throw new Error(`列出模型失败：HTTP ${response.status}`);
  return (await response.json()) as ModelsResponse;
}

/** 供测试与诊断使用。 */
export { ChatHttpError, burnedByReasoning, escalateBudget };
