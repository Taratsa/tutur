import { expect, test } from "bun:test";
import { syllableOptions } from "../src/lib/syllable-game.ts";

test("builds four distinct syllable splits containing the correct one", () => {
  const options = syllableOptions("abadi", "aba·di");
  expect(options).toHaveLength(4);
  expect(new Set(options).size).toBe(4);
  expect(options[0]).toBe("aba·di");
  expect(options).toContain("ab·adi");
  for (const option of options) {
    expect(option.replaceAll("·", "")).toBe("abadi");
    expect(option.split("·")).toHaveLength(2);
  }
});

test("keeps the same syllable count for three-syllable words", () => {
  const options = syllableOptions("adaptasi", "adap·ta·si");
  expect(options).toHaveLength(4);
  expect(new Set(options).size).toBe(4);
  expect(options[0]).toBe("adap·ta·si");
  for (const option of options) {
    expect(option.replaceAll("·", "")).toBe("adaptasi");
    expect(option.split("·")).toHaveLength(3);
    expect(option.split("·").every(Boolean)).toBe(true);
  }
});

test("rejects a split that does not match the word", () => {
  expect(() => syllableOptions("abadi", "ab·a")).toThrow();
  expect(() => syllableOptions("Abadi", "Aba·di")).toThrow();
});
