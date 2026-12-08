import { describe, expect, it } from "vitest";
import { invokeLLM } from "./_core/llm";
import { buildChatPayload, burnedByReasoning, escalateBudget, normalizeChatResponse, type JsonMode } from "./adapters/llm";

const messages = [
  { role: "system" as const, content: "你是文案助手。" },
  { role: "user" as const, content: "生成文案" },
];

const schema = {
  name: "ip_caption",
  strict: true,
  schema: {
    type: "object",
    properties: { title: { type: "string" }, needsInfo: { type: "boolean" } },
    required: ["title", "needsInfo"],
  },
};

function payloadFor(mode: JsonMode) {
  return buildChatPayload(
    { messages, response_format: { type: "json_schema", json_schema: schema }, max_tokens: 600, model: "gpt-6-luna" },
    { model: "qwen-plus", jsonMode: mode },
  );
}

describe("文案模型适配", () => {
  it("json_schema 模式把 Schema 交给厂商原生校验", () => {
    const payload = payloadFor("json_schema");
    expect(payload.model).toBe("qwen-plus");
    expect(payload.max_tokens).toBe(600);
    expect(payload.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "ip_caption", schema: schema.schema, strict: true },
    });
  });

  it("json_object 模式同时注入 Schema 说明", () => {
    const payload = payloadFor("json_object");
    expect(payload.response_format).toEqual({ type: "json_object" });
    const system = (payload.messages as Array<{ content: string }>)[0]!.content;
    expect(system).toContain("ip_caption");
    expect(system).toContain("只输出一个 JSON 对象");
  });

  it("prompt 模式不发送 response_format", () => {
    const payload = payloadFor("prompt");
    expect(payload).not.toHaveProperty("response_format");
    expect((payload.messages as Array<{ content: string }>)[0]!.content).toContain("JSON Schema");
  });

  it("不把旧平台的 thinking/reasoning 字段发给国内厂商", () => {
    const payload = buildChatPayload(
      { messages, thinking: { type: "enabled" }, reasoning: { effort: "none" }, maxTokens: 100 },
      { model: "deepseek-chat", jsonMode: "prompt" },
    );
    expect(payload).not.toHaveProperty("thinking");
    expect(payload).not.toHaveProperty("reasoning");
  });

  it("兼容返回数组内容与缺失 finish_reason 的厂商响应", () => {
    const result = normalizeChatResponse(
      {
        id: "x",
        created: 1,
        model: "qwen",
        choices: [
          { index: 0, message: { role: "assistant", content: [{ type: "text", text: '{"a":1}' }] }, finish_reason: "stop" },
        ],
      },
      "fallback",
    );
    expect(result.choices[0]!.message.content).toBe('{"a":1}');
    expect(result.choices[0]!.finish_reason).toBe("stop");
  });

  it("mock 模式只返回 needsInfo，不编造视频内容", async () => {
    process.env.AI_PROVIDER = "mock";
    const result = await invokeLLM({
      messages,
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: 600,
    });
    expect(result.choices[0]!.finish_reason).toBe("stop");
    const parsed = JSON.parse(result.choices[0]!.message.content as string);
    expect(parsed.needsInfo).toBe(true);
    expect(parsed.title).toBe("");
    expect(parsed.body).toBe("");
  });

  // 推理型模型（星辰 xing4.1 等）的思考内容同样吃掉 max_tokens，
  // 预算偏小时正文会被整段挤掉，必须识别出来并抬预算重试。
  it("识别被思考内容挤占的空输出", () => {
    expect(burnedByReasoning({ choices: [{ index: 0, message: { role: "assistant", content: "" }, finish_reason: "length" }] })).toBe(true);
    expect(burnedByReasoning({ choices: [{ index: 0, message: { role: "assistant", content: "" }, finish_reason: "stop" }] })).toBe(true);
    expect(burnedByReasoning({ choices: [{ index: 0, message: { role: "assistant", content: '{"a":1}' }, finish_reason: "stop" }] })).toBe(false);
  });

  it("抬预算时不会压低也不会无限放大", () => {
    expect(escalateBudget({ max_tokens: 600 })?.max_tokens).toBe(3_000);
    expect(escalateBudget({ max_tokens: 2_200 })?.max_tokens).toBe(8_800);
    expect(escalateBudget({ max_tokens: 6_000 })?.max_tokens).toBe(16_000);
    expect(escalateBudget({ max_tokens: 16_000 })).toBeNull();
    expect(escalateBudget({})).toBeNull();
  });
});
