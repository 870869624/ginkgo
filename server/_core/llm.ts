/**
 * 兼容旧调用面的模型入口。
 * 业务代码继续 invokeLLM(params)，真正的厂商适配在 server/adapters/llm。
 */
export type {
  Role,
  TextContent,
  ImageContent,
  FileContent,
  MessageContent,
  Message,
  Tool,
  ToolChoicePrimitive,
  ToolChoiceByName,
  ToolChoiceExplicit,
  ToolChoice,
  InvokeParams,
  ToolCall,
  InvokeResult,
  JsonSchema,
  OutputSchema,
  ResponseFormat,
  ModelInfo,
  ModelsResponse,
} from "../adapters/llm/types";

export { invokeLLM, listLLMModels } from "../adapters/llm/index";
