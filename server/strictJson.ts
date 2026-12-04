import { z } from "zod";
import type { InvokeResult } from "./_core/llm";

// Never repair partial JSON or accept filtered/truncated completions.
export class ModelJsonResponseError extends Error {
  constructor(public readonly code: "incomplete" | "empty" | "syntax" | "schema") {
    super(`Model JSON response rejected: ${code}`);
    this.name = "ModelJsonResponseError";
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map(k => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

// The provider sometimes emits the same full object twice, with key order
// changed. Consume the ENTIRE response: exactly two complete, identical JSON
// objects with whitespace only between them. Never select one conflicting draft.
function identicalDuplicate(json: string): unknown {
  const objects: unknown[] = [];
  let i = 0;
  while (i < json.length) {
    while (/\s/.test(json[i] ?? '') && i < json.length) i++;
    if (i === json.length) break;
    if (json[i] !== '{' || objects.length >= 2) throw new ModelJsonResponseError('syntax');
    const start = i;
    let depth = 0, quoted = false, escaped = false;
    for (; i < json.length; i++) {
      const c = json[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { i++; break; }
    }
    if (quoted || depth !== 0) throw new ModelJsonResponseError('syntax');
    try { objects.push(JSON.parse(json.slice(start, i))); }
    catch { throw new ModelJsonResponseError('syntax'); }
  }
  if (objects.length !== 2 || canonical(objects[0]) !== canonical(objects[1])) throw new ModelJsonResponseError('syntax');
  return objects[0];
}

export function parseStrictJsonResponse<T>(
  response: Pick<InvokeResult, "choices">,
  schema: z.ZodType<T>,
): T {
  const choice = response.choices?.[0];
  if (choice?.finish_reason !== "stop") throw new ModelJsonResponseError("incomplete");
  const content = choice.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new ModelJsonResponseError("empty");
  let json = content.trim();
  const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(json);
  if (fence) json = fence[1].trim();
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { parsed = identicalDuplicate(json); }
  const result = schema.safeParse(parsed);
  if (!result.success) throw new ModelJsonResponseError("schema");
  return result.data;
}
