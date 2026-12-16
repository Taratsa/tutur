import { expect, test } from "bun:test";
import { scrambleWord } from "../src/lib/anagram-game.js";
import { clueFromDefinition } from "../src/lib/clue.js";

test("scrambles letters without losing any", () => {
  const scrambled = scrambleWord("kata", () => 0.2);
  expect([...scrambled].sort()).toEqual([..."kata"].sort());
  expect(scrambled).not.toBe("kata");
});

test("changes the letter order even when random returns the identity order", () => {
  const scrambled = scrambleWord("kata", () => 0.999);
  expect([...scrambled].sort()).toEqual([..."kata"].sort());
  expect(scrambled).not.toBe("kata");
});

test("keeps words with a single letter kind unchanged", () => {
  expect(scrambleWord("aaaa")).toBe("aaaa");
  expect(scrambleWord("a")).toBe("a");
});

test("cleans definitions into first-sense clues", () => {
  expect(
    clueFromDefinition(
      "nama n kata untuk menyebut atau memanggil orang (tempat, barang, binatang, dan sebagainya): nama nya tiga huruf",
    ),
  ).toBe("Kata untuk menyebut atau memanggil orang (tempat, barang, binatang, dan sebagainya)");
  expect(clueFromDefinition("alih v pindah; ganti; tukar; ubah").startsWith("Pindah")).toBe(true);
  expect(clueFromDefinition("yg dng dr").length).toBeGreaterThan(0);
});
