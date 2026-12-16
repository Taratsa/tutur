import { expect, test } from "bun:test";
import { dedupeDefinitions, splitSenses } from "../src/lib/definition.js";

test("dedupeDefinitions drops identical copies and the plain-text twin", () => {
  const marked = { html: "<b>be·nar</b>", type: 1 };
  expect(
    dedupeDefinitions([marked, { ...marked }, { html: "be.nar\nAdjektiva", type: 2 }]),
  ).toEqual([marked]);
});

test("dedupeDefinitions keeps plain-text records when no marked-up record exists", () => {
  const plain = { html: "ag.ro.nom", type: 2 };
  expect(dedupeDefinitions([plain])).toEqual([plain]);
});

test("splitSenses breaks before each sense number but not homograph numbers", () => {
  expect(splitSenses("<b>be·nar</b> <i>a</i> <b>1</b> betul; <b>2</b> adil")).toBe(
    "<b>be·nar</b> <i>a</i><br><b>1</b> betul;<br><b>2</b> adil",
  );
  expect(splitSenses("<b><sup>1</sup>abu</b> <i>n</i> <b>1</b> sisa")).toBe(
    "<b><sup>1</sup>abu</b> <i>n</i><br><b>1</b> sisa",
  );
});
