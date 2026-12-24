const abbreviations: [RegExp, string][] = [
  [/\byg\b/gu, "yang"],
  [/\bdng\b/gu, "dengan"],
  [/\bdg\b/gu, "dengan"],
  [/\bdr\b/gu, "dari"],
  [/\bdl\b/gu, "dalam"],
  [/\butk\b/gu, "untuk"],
  [/\bdsb\b/gu, "dan sebagainya"],
  [/\bdll\b/gu, "dan lain-lain"],
  [/\bspt\b/gu, "seperti"],
  [/\bmsl\b/gu, "misalnya"],
  [/\bsbg\b/gu, "sebagai"],
  [/\bkpd\b/gu, "kepada"],
  [/\bthd\b/gu, "terhadap"],
  [/\bpd\b/gu, "pada"],
];

// First sense only: no headword, label, sense numbers, or example sentences.
export function clueFromDefinition(text: string): string {
  let clue = String(text)
    .split("\n")[0]
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:\d+)?[\p{L}·./-]+\s+(?:n|v|a|adv|pron|num|p|prep|konj)\s+/iu, "")
    .replace(/^\d+\s+/u, "")
    .replace(/^\p{Lu}\p{Ll}{1,5}\s+(?=\p{Ll})/u, "")
    .split(/:\s|\s\d+\s/u)[0]
    .replace(/[;:,]\s*$/u, "");
  for (const [pattern, full] of abbreviations) clue = clue.replace(pattern, full);
  clue = clue.slice(0, 120).trim();
  return clue.charAt(0).toLocaleUpperCase("id-ID") + clue.slice(1);
}
