import { describe, expect, it } from "vitest";
import { newId } from "../shared/id";

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("newId", () => {
  it("优先使用 crypto.randomUUID", () => {
    const original = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", {
      value: { randomUUID: () => "11111111-1111-4111-8111-111111111111" },
      configurable: true,
    });
    try {
      expect(newId()).toBe("11111111-1111-4111-8111-111111111111");
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
    }
  });

  // http://内网IP 访问时浏览器不提供 crypto.randomUUID，只有 getRandomValues。
  it("缺少 randomUUID 时用 getRandomValues 拼出合法 v4", () => {
    const original = globalThis.crypto;
    const calls: number[] = [];
    Object.defineProperty(globalThis, "crypto", {
      value: {
        getRandomValues: (array: Uint8Array) => {
          calls.push(array.length);
          for (let i = 0; i < array.length; i++) array[i] = 0xff;
          return array;
        },
      },
      configurable: true,
    });
    try {
      const id = newId();
      expect(calls).toEqual([16]);
      expect(id).toMatch(uuidV4);
      // 版本位与变体位必须被强制覆盖，不能保留全 0xff。
      expect(id.slice(14, 15)).toBe("4");
      expect(["8", "9", "a", "b"]).toContain(id.slice(19, 20).toLowerCase());
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
    }
  });

  it("完全没有 crypto 时也不会抛错", () => {
    const original = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    try {
      expect(newId()).toMatch(uuidV4);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
    }
  });
});