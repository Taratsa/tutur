import { mkdir, rm, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { createSlugMap, extendSlugMap, readableSlug } from "../shared/src/slug.ts";
import { groupDictionaryRecords } from "../shared/src/grouping.ts";
import {
  cleanMakna,
  definitionToText,
  sanitizeDefinition,
  truncateText,
} from "../shared/src/sanitize.ts";
import { displayWord, normalizeWord, tokenText, wordLetter } from "../shared/src/normalization.ts";
import type {
  EtymologyRelation,
  ExtraItem,
  FamilyGroup,
  KaikkiEntry,
  PreparedDefinition,
  PreparedDefinitionMeta,
  PreparedExtras,
  SlangRelation,
} from "../shared/src/types.ts";

interface DictionaryRecord {
  _id: number;
  word: string;
  arti: string;
  type: number;
}

interface BakuRecord {
  id: number;
  word: string;
  wrong: string;
  explain: string;
  clue: string;
}

interface SinonimRecord {
  id: number;
  kata_a: string;
  kata_b: string;
  jenis: string;
  penjelasan: string;
  penggunaan_a: string;
  penggunaan_b: string;
}

interface AntonimRecord {
  id: number;
  kata_a: string;
  kata_b: string;
  jenis_oposisi: string;
  bidang: string;
  tingkat_keyakinan: string;
  penjelasan: string;
  penggunaan_a: string;
  penggunaan_b: string;
  catatan: string;
}

interface RelationRecord {
  id?: number;
  kata_a?: string;
  kata_b?: string;
  word?: string;
  wrong?: string;
  jenis?: string;
  jenis_oposisi?: string;
  bidang?: string;
  tingkat_keyakinan?: string;
  penjelasan?: string;
  explain?: string;
  penggunaan_a?: string;
  penggunaan_b?: string;
  clue?: string;
  catatan?: string;
}

interface SlangRecord {
  id: number;
  slang: string;
  formal: string;
  in_dictionary: boolean;
  categories: string[];
}

interface EnrichmentRecord {
  word: string;
  frequency: number;
  root: string;
  category: string;
  root_rank: number;
  root_frequency: number;
}

interface IndolexRecord {
  word: string;
  frequency: number;
  category: string;
  root: string;
}

interface EtymologyRecord {
  term_id: string;
  lang: string;
  term: string;
  reltype: string;
  related_term_id: string | null;
  related_lang: string | null;
  related_term: string | null;
  position: number;
  group_tag: string | null;
  parent_tag: string | null;
  parent_position: number | null;
}

interface V6Record {
  kata: string;
  lema: string[];
  makna?: string[];
  etimologi?: string;
  pelafalan?: string;
  contoh?: string[];
  turunan?: string[];
  gabungan_kata?: string[];
  peribahasa?: string[];
  kiasan?: string[];
  varian?: string[];
}

interface KaikkiFormRecord {
  form?: string;
  tags?: string[];
}

interface KaikkiSoundRecord {
  ipa?: string;
}

interface KaikkiHyphenationRecord {
  parts?: string[];
}

interface KaikkiRecord {
  word: string;
  lang_code: string;
  pos: string;
  pos_title?: string;
  etymology_text?: string;
  forms?: KaikkiFormRecord[];
  sounds?: KaikkiSoundRecord[];
  hyphenation?: string[];
  hyphenations?: KaikkiHyphenationRecord[];
  derived?: { word?: string }[];
  senses?: { synonyms?: { word?: string }[] }[];
}

interface NormalizedRelation {
  id: number;
  word: string;
  wrong: string;
  normalizedWord: string;
  normalizedWrong: string;
  type: string | null;
  oppositionType: string | null;
  field: string | null;
  confidence: string | null;
  explanation: string;
  usageA: string;
  usageB: string;
  clue: string | null;
  note: string | null;
}

interface Relations {
  baku: NormalizedRelation[];
  sinonim: NormalizedRelation[];
  antonim: NormalizedRelation[];
  slang: SlangRelation[];
  etymology: EtymologyRelation[];
}

interface EnrichmentData {
  frequency: number;
  root: string;
  rootRank: number | null;
  rootFrequency: number | null;
}

interface FormEntry {
  word: string;
  normalized: string;
  frequency: number;
}

type ExtraKey = "examples" | "derivations" | "compounds" | "proverbs" | "idioms" | "variants";

interface ExtrasAccumulator {
  pronunciation: string;
  etymology: string;
  examples: Set<string>;
  derivations: Set<string>;
  compounds: Set<string>;
  proverbs: Set<string>;
  idioms: Set<string>;
  variants: Set<string>;
}

interface RelatedItem {
  word: string;
  slug: string;
  kind: string;
}

type Edition = "IV" | "VI";

interface PreparedEntryOutput {
  id: number;
  word: string;
  normalizedWord: string;
  slug: string;
  letter: string;
  tokenText: string;
  definitions: (PreparedDefinition | PreparedDefinitionMeta)[];
  syllabifications: string[];
  frequency: number | null;
  root: string | null;
  rootRank: number | null;
  rootFrequency?: number | null;
  extras: PreparedExtras | null;
  v6Definitions: PreparedDefinitionMeta[];
  editions: Edition[];
  related?: RelatedItem[];
}

const root = new URL("../", import.meta.url);
const sourcePaths = {
  dictionary: new URL("data/edisi-IV/dictionary__JSON.json", root),
  baku: new URL("data/baku-nonbaku/dictionary_baku_nonbaku__JSON.json", root),
  sinonim: new URL("data/sinonim/dictionary_sinonim__JSON.json", root),
  antonim: new URL("data/antonim/dictionary_antonim__JSON.json", root),
  enrichment: new URL("data/indolex/kbbi_edisi_iv_enrichment__JSON.json", root),
  indolex: new URL("data/indolex/indolex__JSON.json", root),
  alay: new URL("data/kamus-alay/dictionary_kamus_alay__JSON.json", root),
  v6: new URL("data/kbbi-v6/kbbi_v6__JSON.json", root),
  etymology: new URL("data/etymology-db/etymology_db_indonesian__JSON.json", root),
  kaikki: new URL("data/kaikki/kaikki.org-dictionary-Indonesian.jsonl.gz", root),
};
const outputDirectory = new URL("../build/data/", import.meta.url);

const FAMILY_MEMBER_LIMIT = 40;
const EXTRAS_LIMITS = {
  examples: 12,
  derivations: 30,
  compounds: 40,
  proverbs: 12,
  idioms: 12,
  variants: 12,
};
// Id sumber KBBI IV berhenti di ~115.988; entri KBBI VI baru memakai rentang
// ini supaya tidak pernah bertabrakan dengan id sumber mana pun.
const V6_ENTRY_ID_BASE = 200000;
const KAIKKI_LIMITS = {
  forms: 16,
  derived: 24,
  synonyms: 16,
  pronunciations: 4,
  hyphenations: 4,
};
const KAIKKI_POS_LABELS: Record<string, string> = {
  adj: "Adjektiva",
  adv: "Adverbia",
  article: "Artikel",
  character: "Huruf",
  classifier: "Penggolong",
  conjunction: "Konjungsi",
  conj: "Konjungsi",
  circumfix: "Konfiks",
  det: "Determiner",
  infix: "Infiks",
  interj: "Interjeksi",
  intj: "Interjeksi",
  name: "Nama diri",
  noun: "Nomina",
  num: "Numeralia",
  particle: "Partikel",
  phrase: "Frasa",
  post: "Postposisi",
  postp: "Postposisi",
  prefix: "Prefiks",
  prep: "Preposisi",
  prep_phrase: "Frasa preposisional",
  pron: "Pronomina",
  proverb: "Peribahasa",
  root: "Akar kata",
  suffix: "Sufiks",
  symbol: "Simbol",
  verb: "Verba",
};

async function readCollection<T>(url: URL, key: string | null): Promise<T[]> {
  const parsed: unknown = await Bun.file(url).json();
  const collection: unknown = key ? (parsed as Record<string, unknown>)[key] : parsed;
  if (!Array.isArray(collection)) {
    throw new TypeError(`Expected an array at ${url.pathname}${key ? `#${key}` : ""}`);
  }
  return collection as T[];
}

async function readJsonLinesGzip<T>(url: URL): Promise<T[]> {
  const text = gunzipSync(Buffer.from(await Bun.file(url).arrayBuffer())).toString("utf8");
  return text
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line, index): T => {
      try {
        const parsed: unknown = JSON.parse(line);
        return parsed as T;
      } catch (error) {
        throw new Error(`Invalid JSONL at ${url.pathname}, line ${index + 1}`, { cause: error });
      }
    });
}

function sourceId(record: { id?: number; _id?: number }, index: number): number {
  return Number.isInteger(record?.id) || Number.isInteger(record?._id)
    ? (record.id ?? record._id)!
    : index + 1;
}

function cleanText(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeRelation(
  record: RelationRecord,
  index: number,
  kind: string,
): NormalizedRelation {
  const kataA = displayWord(record.kata_a ?? record.word);
  const kataB = displayWord(record.kata_b ?? record.wrong);
  if (!normalizeWord(kataA) || !normalizeWord(kataB)) {
    throw new Error(`Invalid ${kind} relation at index ${index}`);
  }
  return {
    id: sourceId(record, index),
    word: kataA,
    wrong: kataB,
    normalizedWord: normalizeWord(kataA),
    normalizedWrong: normalizeWord(kataB),
    type: record.jenis ?? null,
    oppositionType: record.jenis_oposisi ?? null,
    field: record.bidang ?? null,
    confidence: record.tingkat_keyakinan ?? null,
    explanation: String(record.penjelasan ?? record.explain ?? "").trim(),
    usageA: String(record.penggunaan_a ?? "").trim(),
    usageB: String(record.penggunaan_b ?? "").trim(),
    clue: record.clue == null ? null : String(record.clue).trim(),
    note: record.catatan == null ? null : String(record.catatan).trim(),
  };
}

function normalizeSlangRelation(record: SlangRecord, index: number): SlangRelation {
  const slang = displayWord(record.slang);
  const formal = displayWord(record.formal);
  if (!normalizeWord(slang) || !normalizeWord(formal)) {
    throw new Error(`Invalid slang relation at index ${index}`);
  }
  const categories = (Array.isArray(record.categories) ? record.categories : [])
    .map((item) => cleanText(item))
    .filter(Boolean);
  return {
    id: sourceId(record, index),
    slang,
    normalizedSlang: normalizeWord(slang),
    formal,
    normalizedFormal: normalizeWord(formal),
    inDictionary: Boolean(record.in_dictionary),
    categories,
  };
}

function normalizeEtymologyRelation(record: EtymologyRecord, index: number): EtymologyRelation {
  const term = displayWord(record?.term);
  const termId = cleanText(record?.term_id);
  const lang = cleanText(record?.lang);
  const relationType = cleanText(record?.reltype);
  if (!term || !normalizeWord(term) || !termId || !lang || !relationType) {
    throw new Error(`Invalid etymology relation at index ${index}`);
  }
  const nullableText = (value: unknown): string | null => {
    const text = cleanText(value);
    return text || null;
  };
  const nullableInteger = (value: unknown): number | null =>
    typeof value === "number" && Number.isInteger(value) ? value : null;
  return {
    id: index + 1,
    termId,
    lang,
    term,
    normalizedTerm: normalizeWord(term),
    relationType,
    relatedTermId: nullableText(record.related_term_id),
    relatedLang: nullableText(record.related_lang),
    relatedTerm: nullableText(record.related_term),
    position: nullableInteger(record.position),
    groupTag: nullableText(record.group_tag),
    parentTag: nullableText(record.parent_tag),
    parentPosition: nullableInteger(record.parent_position),
  };
}

function uniqueText(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  return values
    .map((value) => cleanText(value))
    .filter((value) => value && !seen.has(value) && seen.add(value));
}

function normalizeSyllabification(value: unknown): string {
  return cleanText(value).replace(/[.‧]/gu, "·");
}

function syllabifiedHeadword(text: string, word: string): string | null {
  const pattern = [...word]
    .map((character) => {
      const escaped = character.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
      if (/\p{L}|\p{N}/u.test(character)) return `${escaped}[·.]?`;
      return /\s/u.test(character) ? "\\s+" : escaped;
    })
    .join("");
  const candidate = text.match(new RegExp(`^\\d*(${pattern})`, "iu"))?.[1] ?? "";
  return /[·.]/u.test(candidate) ? normalizeSyllabification(candidate) : null;
}

function normalizeKaikkiEntry(record: KaikkiRecord, index: number): KaikkiEntry | null {
  if (record?.lang_code !== "id") return null;
  const word = displayWord(record.word);
  const normalizedWord = normalizeWord(word);
  if (!normalizedWord) throw new Error(`Invalid Kaikki entry at index ${index}`);
  const forms = (Array.isArray(record.forms) ? record.forms : [])
    .map((form) => ({
      text: displayWord(form?.form),
      tags: uniqueText(Array.isArray(form?.tags) ? form.tags : []),
    }))
    .filter((form) => form.text)
    .slice(0, KAIKKI_LIMITS.forms);
  const pronunciations = uniqueText(
    (Array.isArray(record.sounds) ? record.sounds : []).map((sound) => sound?.ipa),
  ).slice(0, KAIKKI_LIMITS.pronunciations);
  const hyphenations = uniqueText([
    ...(Array.isArray(record.hyphenation) ? record.hyphenation : []),
    ...(Array.isArray(record.hyphenations) ? record.hyphenations : []).map((item) =>
      Array.isArray(item?.parts) ? item.parts.join("·") : "",
    ),
  ])
    .map(normalizeSyllabification)
    .slice(0, KAIKKI_LIMITS.hyphenations);
  const derived = uniqueText(
    (Array.isArray(record.derived) ? record.derived : []).map((item) => item?.word),
  ).slice(0, KAIKKI_LIMITS.derived);
  const synonyms = uniqueText(
    (Array.isArray(record.senses) ? record.senses : []).flatMap((sense) =>
      Array.isArray(sense?.synonyms) ? sense.synonyms.map((item) => item?.word) : [],
    ),
  ).slice(0, KAIKKI_LIMITS.synonyms);
  return {
    id: index + 1,
    word,
    normalizedWord,
    partOfSpeech:
      cleanText(record.pos_title) ||
      KAIKKI_POS_LABELS[record.pos] ||
      cleanText(record.pos) ||
      "Kelas kata tidak diketahui",
    etymology: cleanText(record.etymology_text) || null,
    pronunciations,
    hyphenations,
    forms,
    derived,
    synonyms,
  };
}

function buildKaikkiEntries(records: KaikkiRecord[], canonicalWords: Set<string>): KaikkiEntry[] {
  return records
    .map(normalizeKaikkiEntry)
    .filter(
      (entry): entry is KaikkiEntry =>
        entry !== null &&
        canonicalWords.has(entry.normalizedWord) &&
        (entry.etymology !== null ||
          entry.pronunciations.length > 0 ||
          entry.hyphenations.length > 0 ||
          entry.forms.length > 0 ||
          entry.derived.length > 0 ||
          entry.synonyms.length > 0),
    );
}

function buildRelated(
  entries: readonly PreparedEntryOutput[],
  relations: Relations,
  slugMap: Map<string, string>,
): Map<string, RelatedItem[]> {
  const relatedByWord = new Map<string, Map<string, RelatedItem>>(
    entries.map((entry) => [entry.normalizedWord, new Map()]),
  );
  const add = (
    left: { normalizedWord: string; word: string },
    right: { normalizedWord: string; word: string },
    kind: string,
  ): void => {
    const leftMap = relatedByWord.get(left.normalizedWord);
    const rightMap = relatedByWord.get(right.normalizedWord);
    if (leftMap && rightMap && left.normalizedWord !== right.normalizedWord) {
      leftMap.set(right.normalizedWord, {
        word: right.word,
        slug: slugMap.get(right.normalizedWord)!,
        kind,
      });
      rightMap.set(left.normalizedWord, {
        word: left.word,
        slug: slugMap.get(left.normalizedWord)!,
        kind,
      });
    }
  };

  for (const relation of relations.baku) {
    add(
      { normalizedWord: relation.normalizedWord, word: relation.word },
      { normalizedWord: relation.normalizedWrong, word: relation.wrong },
      "Baku & nonbaku",
    );
  }
  for (const relation of relations.sinonim) {
    add(
      { normalizedWord: relation.normalizedWord, word: relation.word },
      { normalizedWord: relation.normalizedWrong, word: relation.wrong },
      "Sinonim",
    );
  }
  for (const relation of relations.antonim) {
    add(
      { normalizedWord: relation.normalizedWord, word: relation.word },
      { normalizedWord: relation.normalizedWrong, word: relation.wrong },
      "Antonim",
    );
  }

  return new Map<string, RelatedItem[]>(
    [...relatedByWord].map(([word, values]) => [
      word,
      [...values.values()].sort(
        (left, right) =>
          left.word.localeCompare(right.word, "id") || left.kind.localeCompare(right.kind, "id"),
      ),
    ]),
  );
}

function buildEnrichmentIndex(records: EnrichmentRecord[]): Map<string, EnrichmentData> {
  const enrichmentByWord = new Map<string, EnrichmentData>();
  for (const record of records) {
    const key = normalizeWord(record?.word);
    if (!key || enrichmentByWord.has(key)) continue;
    enrichmentByWord.set(key, {
      frequency: Number(record.frequency ?? 0),
      root: cleanText(record.root),
      rootRank: Number.isInteger(record.root_rank) ? record.root_rank : null,
      rootFrequency: Number.isInteger(record.root_frequency) ? record.root_frequency : null,
    });
  }
  return enrichmentByWord;
}

function buildFormsByRoot(records: IndolexRecord[]): Map<string, Map<string, FormEntry>> {
  const formsByRoot = new Map<string, Map<string, FormEntry>>();
  for (const record of records) {
    const normalizedRoot = normalizeWord(record?.root);
    const normalizedForm = normalizeWord(record?.word);
    if (!normalizedRoot || !normalizedForm) continue;
    let bucket = formsByRoot.get(normalizedRoot);
    if (!bucket) {
      bucket = new Map();
      formsByRoot.set(normalizedRoot, bucket);
    }
    const frequency = Number(record.frequency ?? 0);
    const existing = bucket.get(normalizedForm);
    if (!existing || frequency > existing.frequency) {
      bucket.set(normalizedForm, {
        word: displayWord(record.word),
        normalized: normalizedForm,
        frequency,
      });
    }
  }
  return formsByRoot;
}

function buildFamilies(
  formsByRoot: Map<string, Map<string, FormEntry>>,
  slugMap: Map<string, string>,
): FamilyGroup[] {
  const families: FamilyGroup[] = [];
  for (const [normalizedRoot, bucket] of formsByRoot) {
    const rootSlug = slugMap.get(normalizedRoot);
    if (!rootSlug) continue;
    const members = [...bucket.values()]
      .filter((member) => member.normalized !== normalizedRoot)
      .sort(
        (left, right) =>
          right.frequency - left.frequency || left.word.localeCompare(right.word, "id"),
      )
      .slice(0, FAMILY_MEMBER_LIMIT)
      .map((member) => ({
        text: member.word,
        slug: slugMap.get(member.normalized) ?? null,
        frequency: member.frequency,
      }));
    if (members.length) families.push({ root: normalizedRoot, rootSlug, members });
  }
  return families.sort((left, right) =>
    left.root < right.root ? -1 : left.root > right.root ? 1 : 0,
  );
}

function createExtras(): ExtrasAccumulator {
  return {
    pronunciation: "",
    etymology: "",
    examples: new Set(),
    derivations: new Set(),
    compounds: new Set(),
    proverbs: new Set(),
    idioms: new Set(),
    variants: new Set(),
  };
}

function absorbExtras(extras: ExtrasAccumulator, record: V6Record): void {
  if (!extras.pronunciation) extras.pronunciation = cleanText(record.pelafalan);
  if (!extras.etymology) extras.etymology = cleanText(record.etimologi);
  const absorb = (key: ExtraKey, values: unknown): void => {
    if (!Array.isArray(values)) return;
    for (const value of values) {
      const text = cleanText(value);
      if (text) extras[key].add(text);
    }
  };
  absorb("examples", record.contoh);
  absorb("derivations", record.turunan);
  absorb("compounds", record.gabungan_kata);
  absorb("proverbs", record.peribahasa);
  absorb("idioms", record.kiasan);
  absorb("variants", record.varian);
}

function finalizeExtras(extras: ExtrasAccumulator, slugMap: Map<string, string>): PreparedExtras {
  const toList = (values: Iterable<string>, limit: number, withSlug: boolean): ExtraItem[] => {
    const output: ExtraItem[] = [];
    for (const text of values) {
      output.push(
        withSlug ? { text, slug: slugMap.get(normalizeWord(text)) ?? null } : { text, slug: null },
      );
      if (output.length >= limit) break;
    }
    return output;
  };
  return {
    pronunciation: extras.pronunciation || null,
    etymology: extras.etymology || null,
    examples: toList(extras.examples, EXTRAS_LIMITS.examples, false),
    derivations: toList(extras.derivations, EXTRAS_LIMITS.derivations, true),
    compounds: toList(extras.compounds, EXTRAS_LIMITS.compounds, true),
    proverbs: toList(extras.proverbs, EXTRAS_LIMITS.proverbs, false),
    idioms: toList(extras.idioms, EXTRAS_LIMITS.idioms, false),
    variants: toList(extras.variants, EXTRAS_LIMITS.variants, true),
  };
}

function buildV6Index(records: V6Record[]): Map<string, V6Record[]> {
  const byWord = new Map<string, V6Record[]>();
  for (const record of records) {
    const normalizedWord = normalizeWord(record?.kata);
    if (!normalizedWord) continue;
    const group = byWord.get(normalizedWord);
    if (group) group.push(record);
    else byWord.set(normalizedWord, [record]);
  }
  return byWord;
}

function v6DefinitionsFor(records?: V6Record[]): PreparedDefinitionMeta[] {
  const definitions: PreparedDefinitionMeta[] = [];
  for (const record of records ?? []) {
    for (const makna of record?.makna ?? []) {
      for (const cleaned of cleanMakna(makna)) {
        const html = sanitizeDefinition(cleaned);
        const text = definitionToText(html);
        if (text) definitions.push({ html, text });
      }
    }
  }
  return definitions;
}

// Lema memuat bentuk tampil dengan ejaan asli (mis. "3M"); nomor homograf
// seperti "A (1)" dibuang karena tidak mengubah bentuk dasar.
function v6DisplayWord(record: V6Record): string {
  const normalizedWord = normalizeWord(record.kata);
  const lema = Array.isArray(record.lema) ? record.lema[0] : null;
  if (lema) {
    const cleaned = displayWord(lema)
      .replace(/\s*\(\d+\)\s*/gu, " ")
      .trim();
    if (cleaned && normalizeWord(cleaned) === normalizedWord) return cleaned;
  }
  return displayWord(record.kata);
}

// Hanya lema sejati yang diimpor: harus punya makna, bukan bentuk terikat
// (afiks "-kan", "a-"), dan bukan penanda homograf "kata (2)".
function isImportableV6Word(normalizedWord: string, records: V6Record[]): boolean {
  if (normalizedWord.startsWith("-") || normalizedWord.endsWith("-")) return false;
  if (/[\(\)]/u.test(normalizedWord)) return false;
  if (!/^[a-z0-9-]+$/u.test(readableSlug(normalizedWord))) return false;
  return records.some((record) => v6DefinitionsFor([record]).length > 0);
}

function buildV6Extras(
  records: V6Record[],
  slugMap: Map<string, string>,
): Map<string, PreparedExtras> {
  const extrasByWord = new Map<string, ExtrasAccumulator>();
  for (const record of records) {
    const normalizedWord = normalizeWord(record?.kata);
    if (!normalizedWord) continue;
    let extras = extrasByWord.get(normalizedWord);
    if (!extras) {
      extras = createExtras();
      extrasByWord.set(normalizedWord, extras);
    }
    absorbExtras(extras, record);
  }
  return new Map<string, PreparedExtras>(
    [...extrasByWord].map(([word, extras]) => [word, finalizeExtras(extras, slugMap)]),
  );
}

function makeDefinition(record: DictionaryRecord): PreparedDefinition {
  const html = sanitizeDefinition(record.arti);
  const text = definitionToText(html);
  if (!text) throw new Error(`Dictionary definition ${record._id} is empty`);
  return { id: record._id, type: record.type ?? null, html, text };
}

async function main(): Promise<void> {
  const [
    rawDictionary,
    rawBaku,
    rawSinonim,
    rawAntonim,
    rawEnrichment,
    rawIndolex,
    rawAlay,
    rawV6,
    rawEtymology,
    rawKaikki,
  ] = await Promise.all([
    readCollection<DictionaryRecord>(sourcePaths.dictionary, "dictionary"),
    readCollection<BakuRecord>(sourcePaths.baku, "quiz_baku"),
    readCollection<SinonimRecord>(sourcePaths.sinonim, "dictionary_sinonim"),
    readCollection<AntonimRecord>(sourcePaths.antonim, "dictionary_antonim"),
    readCollection<EnrichmentRecord>(sourcePaths.enrichment, "dictionary_enrichment"),
    readCollection<IndolexRecord>(sourcePaths.indolex, "indolex"),
    readCollection<SlangRecord>(sourcePaths.alay, "dictionary_kamus_alay"),
    readCollection<V6Record>(sourcePaths.v6, null),
    readCollection<EtymologyRecord>(sourcePaths.etymology, "etymology_db_indonesian"),
    readJsonLinesGzip<KaikkiRecord>(sourcePaths.kaikki),
  ]);

  const groups = groupDictionaryRecords(
    [...rawDictionary].sort((left, right) => Number(left._id) - Number(right._id)),
  );
  const ivSlugData = createSlugMap(groups.map((group) => group.normalizedWord));
  const canonicalWords = new Set(groups.map((group) => group.normalizedWord));
  const v6Index = buildV6Index(rawV6);
  const v6OnlyGroups = [...v6Index]
    .filter(
      ([normalizedWord, records]) =>
        !canonicalWords.has(normalizedWord) && isImportableV6Word(normalizedWord, records),
    )
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
  const slugData = extendSlugMap(
    ivSlugData,
    v6OnlyGroups.map(([word]) => word),
  );
  const relations: Relations = {
    baku: rawBaku.map((record, index) => normalizeRelation(record, index, "baku")),
    sinonim: rawSinonim.map((record, index) => normalizeRelation(record, index, "sinonim")),
    antonim: rawAntonim.map((record, index) => normalizeRelation(record, index, "antonim")),
    slang: rawAlay.map((record, index) => normalizeSlangRelation(record, index)),
    etymology: rawEtymology.map(normalizeEtymologyRelation),
  };
  const etymology = relations.etymology;
  const kaikki = buildKaikkiEntries(rawKaikki, canonicalWords);
  const enrichmentByWord = buildEnrichmentIndex(rawEnrichment);
  const formsByRoot = buildFormsByRoot(rawIndolex);
  const families = buildFamilies(formsByRoot, slugData.wordToSlug);
  const extrasByWord = buildV6Extras(rawV6, slugData.wordToSlug);

  const entries: PreparedEntryOutput[] = groups.map((group): PreparedEntryOutput => {
    const enrichment = enrichmentByWord.get(group.normalizedWord) ?? null;
    const definitions = group.records.map(makeDefinition);
    const v6Definitions = v6DefinitionsFor(v6Index.get(group.normalizedWord));
    return {
      id: group.records[0]._id,
      word: group.word,
      normalizedWord: group.normalizedWord,
      slug: slugData.wordToSlug.get(group.normalizedWord)!,
      letter: wordLetter(group.normalizedWord),
      tokenText: tokenText(group.normalizedWord),
      definitions,
      syllabifications: uniqueText(
        definitions.map((definition) => syllabifiedHeadword(definition.text, group.word)),
      ),
      frequency: enrichment?.frequency ?? null,
      root: enrichment?.root || null,
      rootRank: enrichment?.rootRank ?? null,
      rootFrequency: enrichment?.rootFrequency ?? null,
      extras: extrasByWord.get(group.normalizedWord) ?? null,
      v6Definitions,
      editions: v6Definitions.length ? ["IV", "VI"] : ["IV"],
    };
  });

  let v6EntryId = V6_ENTRY_ID_BASE;
  const v6Entries: PreparedEntryOutput[] = v6OnlyGroups.map(
    ([normalizedWord, records]): PreparedEntryOutput => {
      const record = records[0];
      return {
        id: v6EntryId++,
        word: v6DisplayWord(record),
        normalizedWord,
        slug: slugData.wordToSlug.get(normalizedWord)!,
        letter: wordLetter(normalizedWord),
        tokenText: tokenText(normalizedWord),
        definitions: v6DefinitionsFor(records),
        syllabifications: [],
        frequency: null,
        root: null,
        rootRank: null,
        extras: extrasByWord.get(normalizedWord) ?? null,
        v6Definitions: [],
        editions: ["VI"],
      };
    },
  );
  entries.push(...v6Entries);
  if (slugData.skipped.length > 0) {
    console.warn(
      `SKIPPED_SLUG ${slugData.skipped.length} kata KBBI VI tidak dapat menjadi slug: ${slugData.skipped.slice(0, 5).join(", ")}`,
    );
  }
  const related = buildRelated(entries, relations, slugData.wordToSlug);
  for (const entry of entries) entry.related = related.get(entry.normalizedWord) ?? [];

  const letters: Record<string, string[]> = {};
  for (const entry of entries) (letters[entry.letter] ??= []).push(entry.slug);

  const data = {
    version: 2,
    stats: {
      dictionaryRecords: rawDictionary.length,
      uniqueHeadwords: entries.length,
      duplicateRecords: rawDictionary.length - entries.length,
      bakuRecords: relations.baku.length,
      sinonimRecords: relations.sinonim.length,
      antonimRecords: relations.antonim.length,
      slangRecords: relations.slang.length,
      slugCollisionCount: slugData.collisionCount,
      enrichedWords: entries.filter((entry) => entry.frequency != null).length,
      extrasEntries: entries.filter((entry) => entry.extras).length,
      familyRoots: families.length,
      familyMembers: families.reduce((sum, family) => sum + family.members.length, 0),
      etymologyRecords: rawEtymology.length,
      etymologyTerms: new Set(etymology.map((relation) => relation.normalizedTerm)).size,
      etymologyLinkedTerms: new Set(
        etymology
          .filter((relation) => relation.relatedTerm)
          .map((relation) => relation.normalizedTerm),
      ).size,
      kaikkiRecords: kaikki.length,
      kaikkiTerms: new Set(kaikki.map((entry) => entry.normalizedWord)).size,
      kaikkiEtymologyTerms: new Set(
        kaikki.filter((entry) => entry.etymology).map((entry) => entry.normalizedWord),
      ).size,
      kaikkiHyphenationTerms: new Set(
        kaikki.filter((entry) => entry.hyphenations.length).map((entry) => entry.normalizedWord),
      ).size,
      v6Records: rawV6.length,
      v6OnlyHeadwords: v6Entries.length,
      v6Definitions: entries.reduce((sum, entry) => sum + (entry.v6Definitions?.length ?? 0), 0),
    },
    entries,
    letters,
    relations,
    kaikki,
    families,
  };
  const wordMap = {
    normalizedToSlug: Object.fromEntries(slugData.wordToSlug),
    slugToNormalized: Object.fromEntries(slugData.slugToWord),
  };

  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(new URL("site.json", outputDirectory), JSON.stringify(data), "utf8"),
    writeFile(new URL("word-map.json", outputDirectory), JSON.stringify(wordMap), "utf8"),
  ]);

  const summary = {
    ...data.stats,
    letters: Object.fromEntries(
      Object.entries(letters).map(([letter, slugs]) => [letter, slugs.length]),
    ),
    sampleSummary: truncateText(entries[0].definitions[0].text),
  };
  console.log(`DATA_METRICS ${JSON.stringify(summary)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
