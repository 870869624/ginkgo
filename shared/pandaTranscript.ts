// This is a text-only ASR correction, not story-based idiom identification.
// Callers must opt in for panda; never write this view back to the raw transcript.
export function normalizePandaTranscript(text: string): string {
  if (!text.includes("南郭") || !text.includes("吹") || !/混|凑数/.test(text)) {
    return text;
  }
  // Only these explicitly spoken homophone names are supported. Leave isolated
  // 鱼 / 吹鱼 and filename/path tokens untouched, even with matching story context.
  return text.replace(
    /(?<![\w/\\-])(?:烂鱼充数|滥鱼充数|滥于充数)(?![\w/\\-]|\.[A-Za-z0-9])/g,
    "滥竽充数",
  );
}
