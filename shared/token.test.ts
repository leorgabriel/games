import { afterEach, expect, it, vi } from "vitest";
import { makeToken } from "./token.js";

afterEach(() => vi.unstubAllGlobals());

it("gera token quando randomUUID não existe em HTTP por IP", () => {
  vi.stubGlobal("crypto", {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.fill(0xab);
      return bytes;
    },
  });
  expect(makeToken()).toBe("ab".repeat(16));
});
