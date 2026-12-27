import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { alliterationKey, rhymeKey } from "@tutur/shared/rhyme";
import {
  computeWordIndexTiers,
  getWordPage as readWordPage,
  parseCategories,
  type WordIndexTiers,
} from "@tutur/shared/word";
import { LETTER_ORDER, WORDS_PER_PAGE, letterPath, pageCount } from "./alphabet.ts";

export const RHYME_KINDS = ["akhir", "awal"] as const;
export type RhymeKind = (typeof RHYME_KINDS)[number];

export interface SiteStats {
  dictionaryRecords: number;
  uniqueHeadwords: number;
  duplicateRecords: number;
  bakuRecords: number;
  sinonimRecords: number;
  antonimRecords: number;
  slangRecords: number;
  rhymeKeys: number;
  slugCollisionCount: number;
  enrichedWords: number;
  extrasEntries: number;
  familyRoots: number;
  familyMembers: number;
  kaikkiHyphenationTerms: number;
  letters: Record<string, number>;
}

export interface WordOfDay {
  word: string;
  slug: string;
  summary: string;
}

export interface EntrySummary {
  word: string;
  normalizedWord: string;
  slug: string;
  summary: string;
}

export interface LetterPage {
  letter: string;
  page: number;
  total: number;
  totalPages: number;
  entries: EntrySummary[];
}

export interface WordCard {
  id: number;
  word: string;
  summary: string;
  syllabifications: string[];
  pronunciations: string[];
}

export interface PopularWord {
  word: string;
  slug: string;
  frequency: number | null;
  root: string | null;
}

export interface RhymePageEntry {
  word: string;
  slug: string;
  summary: string;
}

export interface RhymePageData {
  kind: RhymeKind;
  key: string;
  page: number;
  total: number;
  totalPages: number;
  entries: RhymePageEntry[];
}

export interface PopularRhymeGroup {
  key: string;
  total: number;
}

export interface RhymeWord {
  word: string;
  slug: string;
}

export interface RhymeWords {
  key: string;
  words: RhymeWord[];
}

export interface WordRhymes {
  akhir: RhymeWords;
  awal: RhymeWords;
}

export interface GraphNode {
  word: string;
  id: number;
  norm: string;
  freq: number;
  sig: number;
  slug: string | null;
}

export interface WordGraphData {
  word: string;
  freq: number;
  anchorId: number;
  sentences: number;
  nodes: GraphNode[];
  edges: [number, number, number][];
  left: GraphNode[];
  right: GraphNode[];
  examples: string[];
  corpusSentences: number;
}

interface MetadataRow {
  key: string;
  value: string;
}

interface LetterCountRow {
  letter: string;
  count: number;
}

interface SummaryRow {
  word: string;
  normalized_word: string;
  slug: string;
  summary: string;
}

interface DuplicateRow {
  slug: string;
  normalized_word: string;
  summary: string;
}

interface SlugRow {
  slug: string;
}

interface WordCardRow {
  id: number;
  word: string;
  normalized_word: string;
  summary: string;
  syllabifications: string;
}

interface PronunciationRow {
  pronunciation: string | null;
}

interface KaikkiCardRow {
  pronunciations: string;
  hyphenations: string;
}

let database: Database | undefined;
let dailyWordCache: { dayNumber: number; entry: WordOfDay | null } | undefined;

function databaseFile(): string {
  const configured = process.env.UI_DATABASE_PATH || process.env.SEARCH_DB_PATH;
  if (configured) return resolve(process.cwd(), configured);
  const candidates = ["../api/data/search.sqlite", "api/data/search.sqlite", "data/search.sqlite"];
  return (
    candidates.map((path) => resolve(process.cwd(), path)).find(existsSync) ||
    resolve(process.cwd(), candidates[0])
  );
}

function db(): Database {
  database ??= new Database(databaseFile(), { readonly: true, create: false });
  return database;
}

function numberMetadata(): Record<string, number> {
  return Object.fromEntries(
    db()
      .query<MetadataRow, []>("SELECT key, value FROM metadata")
      .all()
      .map((row): [string, number] => [row.key, Number(row.value) || 0]),
  );
}

export function getSiteStats(): SiteStats {
  const metadata = numberMetadata();
  const letters = Object.fromEntries(
    db()
      .query<LetterCountRow, []>("SELECT letter, COUNT(*) AS count FROM entries GROUP BY letter")
      .all()
      .map((row): [string, number] => [row.letter, row.count]),
  );
  return {
    dictionaryRecords: metadata.dictionaryRecords,
    uniqueHeadwords: metadata.uniqueHeadwords,
    duplicateRecords: metadata.dictionaryRecords - metadata.uniqueHeadwords,
    bakuRecords: metadata.bakuRecords,
    sinonimRecords: metadata.sinonimRecords,
    antonimRecords: metadata.antonimRecords,
    slangRecords: metadata.slangRecords,
    rhymeKeys: metadata.rhymeKeys,
    slugCollisionCount: metadata.slugCollisionCount,
    enrichedWords: metadata.enrichedWords,
    extrasEntries: metadata.extrasEntries,
    familyRoots: metadata.familyRoots,
    familyMembers: metadata.familyMembers,
    kaikkiHyphenationTerms: metadata.kaikkiHyphenationTerms,
    letters,
  };
}

export function getWordOfDay(dayNumber: number): WordOfDay | null {
  if (dailyWordCache?.dayNumber === dayNumber) return dailyWordCache.entry;
  const where = "frequency >= 100 AND length(word) BETWEEN 4 AND 18 AND instr(word, ' ') = 0";
  const count =
    db().query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM entries WHERE ${where}`).get()
      ?.count ?? 0;
  if (!count) return null;
  const offset = (dayNumber * 7919) % count;
  const entry = db()
    .query<WordOfDay, [number]>(
      `SELECT word, slug, summary FROM entries WHERE ${where} ORDER BY normalized_word LIMIT 1 OFFSET ?`,
    )
    .get(offset);
  dailyWordCache = { dayNumber, entry };
  return entry;
}

export function getAvailableLetters(): string[] {
  const letters = getSiteStats().letters;
  return LETTER_ORDER.filter((letter) => letters[letter]);
}

// Entri bersufiks angka ("ppk-skpd-2") yang hanya beda tanda hubung dan isinya
// sama dengan entri dasarnya adalah duplikat: Google memilih kanonik lain, jadi
// kita arahkan kanoniknya ke entri dasar dan keluarkan dari sitemap.
let duplicateSlugs: Map<string, string> | undefined;

function getDuplicateSlugs(): Map<string, string> {
  if (!duplicateSlugs) {
    duplicateSlugs = new Map<string, string>();
    const bySlug = db().query<{ normalized_word: string; summary: string }, [string]>(
      "SELECT normalized_word, summary FROM entries WHERE slug = ?",
    );
    const spaced = (value: string) => value.replaceAll("-", " ");
    const candidates = db()
      .query<DuplicateRow, []>(
        "SELECT slug, normalized_word, summary FROM entries WHERE slug GLOB '*-[0-9]*'",
      )
      .all();
    for (const row of candidates) {
      const base = /^(.+)-\d+$/u.exec(row.slug)?.[1];
      if (!base) continue;
      const original = bySlug.get(base);
      if (
        original &&
        original.summary === row.summary &&
        spaced(original.normalized_word) === spaced(row.normalized_word)
      )
        duplicateSlugs.set(row.slug, base);
    }
  }
  return duplicateSlugs;
}

export function getCanonicalSlug(slug: string): string {
  return getDuplicateSlugs().get(slug) ?? slug;
}

let wordIndexTiers: WordIndexTiers | undefined;

export function getWordIndexTiers(): WordIndexTiers {
  return (wordIndexTiers ??= computeWordIndexTiers(db()));
}

export function getWordPaths(): string[] {
  const duplicates = getDuplicateSlugs();
  const tiers = getWordIndexTiers();
  return db()
    .query<SlugRow, []>("SELECT slug FROM entries ORDER BY normalized_word")
    .all()
    .filter(
      (row) =>
        !duplicates.has(row.slug) &&
        !tiers.redirects.has(row.slug) &&
        !tiers.noindex.has(row.slug) &&
        !tiers.unlisted.has(row.slug),
    )
    .map((row) => `/kata/${row.slug}/`);
}

export function getAlphabetPaths(): string[] {
  const stats = getSiteStats();
  return Object.entries(stats.letters).flatMap(([letter, count]) =>
    Array.from({ length: Math.ceil(count / WORDS_PER_PAGE) }, (_, index) =>
      letterPath(letter, index + 1),
    ),
  );
}

function entrySummary(row: SummaryRow): EntrySummary {
  return {
    word: row.word,
    normalizedWord: row.normalized_word,
    slug: row.slug,
    summary: row.summary,
  };
}

export function getLetterPage(letter: string, page: number): LetterPage | null {
  const normalizedLetter = letter.toLocaleLowerCase("id-ID");
  if (!LETTER_ORDER.includes(normalizedLetter)) return null;
  const total =
    db()
      .query<{ count: number }, [string]>("SELECT COUNT(*) AS count FROM entries WHERE letter = ?")
      .get(normalizedLetter)?.count ?? 0;
  const totalPages = pageCount(Array.from({ length: total }));
  if (page < 1 || page > totalPages)
    return { letter: normalizedLetter, page, total, totalPages, entries: [] };
  const entries = db()
    .query<SummaryRow, [string, number, number]>(
      "SELECT word, normalized_word, slug, summary FROM entries WHERE letter = ? ORDER BY normalized_word LIMIT ? OFFSET ?",
    )
    .all(normalizedLetter, WORDS_PER_PAGE, (page - 1) * WORDS_PER_PAGE)
    .map(entrySummary);
  return { letter: normalizedLetter, page, total, totalPages, entries };
}

export function getWordPage(slug: string) {
  return readWordPage(db(), slug);
}

export function getWordCard(slug: string): WordCard | null {
  const entry = db()
    .query<WordCardRow, [string]>(
      "SELECT id, word, normalized_word, summary, syllabifications FROM entries WHERE slug = ?",
    )
    .get(slug);
  if (!entry) return null;
  const kbbiPronunciation = db()
    .query<PronunciationRow, [number]>("SELECT pronunciation FROM entry_extras WHERE entry_id = ?")
    .get(entry.id)?.pronunciation;
  const kaikki = db()
    .query<KaikkiCardRow, [string]>(
      "SELECT pronunciations, hyphenations FROM kaikki_entries WHERE normalized_word = ?",
    )
    .all(entry.normalized_word);
  return {
    id: entry.id,
    word: entry.word,
    summary: entry.summary,
    syllabifications: [
      ...new Set([
        ...parseCategories(entry.syllabifications),
        ...kaikki.flatMap((item) => parseCategories(item.hyphenations)),
      ]),
    ],
    pronunciations: [
      ...new Set([
        ...(kbbiPronunciation
          ? [kbbiPronunciation.startsWith("/") ? kbbiPronunciation : `/${kbbiPronunciation}/`]
          : []),
        ...kaikki.flatMap((item) => parseCategories(item.pronunciations)),
      ]),
    ],
  };
}

export function getPopularWords(limit = 100): PopularWord[] {
  return db()
    .query<PopularWord, [number]>(
      "SELECT word, slug, frequency, root FROM entries WHERE frequency IS NOT NULL ORDER BY frequency DESC, normalized_word LIMIT ?",
    )
    .all(limit)
    .map((row) => ({ word: row.word, slug: row.slug, frequency: row.frequency, root: row.root }));
}

function isRhymeKind(kind: string): kind is RhymeKind {
  return (RHYME_KINDS as readonly string[]).includes(kind);
}

// Hanya kunci yang diterima getRhymeGroup() yang boleh ditautkan; selain itu
// halamannya 404 (mis. singkatan satu huruf).
const RHYME_KEY_PATTERN = /^[a-z0-9]{2,}$/u;

export function getRhymeGroup(kind: string, key: string, page = 1): RhymePageData | null {
  if (!isRhymeKind(kind) || !RHYME_KEY_PATTERN.test(key)) return null;
  const total =
    db()
      .query<{ count: number }, [string, string]>(
        "SELECT COUNT(*) AS count FROM rhyme_keys WHERE kind = ? AND key = ?",
      )
      .get(kind, key)?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / WORDS_PER_PAGE));
  if (total === 0 || page < 1 || page > totalPages) return null;
  const entries = db()
    .query<RhymePageEntry, [string, string, number, number]>(
      "SELECT e.word, e.slug, e.summary FROM (SELECT entry_id FROM rhyme_keys WHERE kind = ? AND key = ? ORDER BY frequency DESC, entry_id LIMIT ? OFFSET ?) AS k JOIN entries AS e ON e.id = k.entry_id",
    )
    .all(kind, key, WORDS_PER_PAGE, (page - 1) * WORDS_PER_PAGE)
    .map((row) => ({ word: row.word, slug: row.slug, summary: row.summary }));
  return { kind, key, page, total, totalPages, entries };
}

// Database read-only: agregasi grup rima tidak pernah berubah selama proses
// hidup, jadi cukup dihitung sekali per jenis agar halaman /rima/ tetap cepat.
const popularRhymeGroupsCache = new Map<string, PopularRhymeGroup[]>();

export function getPopularRhymeGroups(kind: string, limit = 24): PopularRhymeGroup[] {
  if (!isRhymeKind(kind)) return [];
  const cacheKey = `${kind}:${limit}`;
  if (!popularRhymeGroupsCache.has(cacheKey)) {
    popularRhymeGroupsCache.set(
      cacheKey,
      db()
        .query<PopularRhymeGroup, [RhymeKind, number]>(
          "SELECT k.key, COUNT(*) AS total FROM rhyme_keys AS k JOIN entries AS e ON e.id = k.entry_id WHERE k.kind = ? GROUP BY k.key HAVING COUNT(*) > 1 ORDER BY total DESC, k.key LIMIT ?",
        )
        .all(kind, limit)
        .map((row) => ({ key: row.key, total: row.total })),
    );
  }
  return popularRhymeGroupsCache.get(cacheKey)!;
}

export function getWordRhymes(normalizedWord: string, limit = 12): WordRhymes {
  const rhymeQuery =
    "SELECT e.word, e.slug FROM (SELECT entry_id FROM rhyme_keys WHERE kind = ? AND key = ? ORDER BY frequency DESC, entry_id LIMIT ?) AS k JOIN entries AS e ON e.id = k.entry_id WHERE e.normalized_word != ? LIMIT ?";
  const group = (kind: RhymeKind, key: string): RhymeWords => ({
    key,
    words: RHYME_KEY_PATTERN.test(key)
      ? db()
          .query<RhymeWord, [RhymeKind, string, number, string, number]>(rhymeQuery)
          .all(kind, key, limit + 2, normalizedWord, limit)
      : [],
  });
  return {
    akhir: group("akhir", rhymeKey(normalizedWord)),
    awal: group("awal", alliterationKey(normalizedWord)),
  };
}

export function getWordGraph(slug: string): WordGraphData | null {
  const row = db()
    .query<{ data: string; corpus_sentences: string | null }, [string]>(
      "SELECT data, (SELECT value FROM metadata WHERE key = 'graphCorpusSentences') AS corpus_sentences FROM word_graphs WHERE slug = ?",
    )
    .get(slug);
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.data) as Partial<WordGraphData>;
    return Array.isArray(parsed.nodes) && parsed.nodes.length > 0
      ? { ...(parsed as WordGraphData), corpusSentences: Number(row.corpus_sentences) || 0 }
      : null;
  } catch {
    return null;
  }
}

export function getDatabasePath(): string {
  return databaseFile();
}
