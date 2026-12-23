import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { alliterationKey, rhymeKey } from "@tutur/shared/rhyme";
import { getWordPage as readWordPage, parseCategories } from "@tutur/shared/word";
import { LETTER_ORDER, WORDS_PER_PAGE, letterPath, pageCount } from "./alphabet.js";

export const RHYME_KINDS = ["akhir", "awal"];

let database;
let dailyWordCache;

function databaseFile() {
  const configured = process.env.UI_DATABASE_PATH || process.env.SEARCH_DB_PATH;
  if (configured) return resolve(process.cwd(), configured);
  const candidates = ["../api/data/search.sqlite", "api/data/search.sqlite", "data/search.sqlite"];
  return (
    candidates.map((path) => resolve(process.cwd(), path)).find(existsSync) ||
    resolve(process.cwd(), candidates[0])
  );
}

function db() {
  database ??= new Database(databaseFile(), { readonly: true, create: false });
  return database;
}

function numberMetadata() {
  return Object.fromEntries(
    db()
      .query("SELECT key, value FROM metadata")
      .all()
      .map((row) => [row.key, Number(row.value) || 0]),
  );
}

export function getSiteStats() {
  const metadata = numberMetadata();
  const letters = Object.fromEntries(
    db()
      .query("SELECT letter, COUNT(*) AS count FROM entries GROUP BY letter")
      .all()
      .map((row) => [row.letter, row.count]),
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

export function getWordOfDay(dayNumber) {
  if (dailyWordCache?.dayNumber === dayNumber) return dailyWordCache.entry;
  const where = "frequency >= 100 AND length(word) BETWEEN 4 AND 18 AND instr(word, ' ') = 0";
  const count =
    db().query(`SELECT COUNT(*) AS count FROM entries WHERE ${where}`).get()?.count ?? 0;
  if (!count) return null;
  const offset = (dayNumber * 7919) % count;
  const entry = db()
    .query(
      `SELECT word, slug, summary FROM entries WHERE ${where} ORDER BY normalized_word LIMIT 1 OFFSET ?`,
    )
    .get(offset);
  dailyWordCache = { dayNumber, entry };
  return entry;
}

export function getAvailableLetters() {
  const letters = getSiteStats().letters;
  return LETTER_ORDER.filter((letter) => letters[letter]);
}

// Entri bersufiks angka ("ppk-skpd-2") yang hanya beda tanda hubung dan isinya
// sama dengan entri dasarnya adalah duplikat: Google memilih kanonik lain, jadi
// kita arahkan kanoniknya ke entri dasar dan keluarkan dari sitemap.
let duplicateSlugs;

function getDuplicateSlugs() {
  if (!duplicateSlugs) {
    duplicateSlugs = new Map();
    const bySlug = db().query("SELECT normalized_word, summary FROM entries WHERE slug = ?");
    const spaced = (value) => value.replaceAll("-", " ");
    const candidates = db()
      .query("SELECT slug, normalized_word, summary FROM entries WHERE slug GLOB '*-[0-9]*'")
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

export function getCanonicalSlug(slug) {
  return getDuplicateSlugs().get(slug) ?? slug;
}

export function getWordPaths() {
  const duplicates = getDuplicateSlugs();
  return db()
    .query("SELECT slug FROM entries ORDER BY normalized_word")
    .all()
    .filter((row) => !duplicates.has(row.slug))
    .map((row) => `/kata/${row.slug}/`);
}

export function getAlphabetPaths() {
  const stats = getSiteStats();
  return Object.entries(stats.letters).flatMap(([letter, count]) =>
    Array.from({ length: Math.ceil(count / WORDS_PER_PAGE) }, (_, index) =>
      letterPath(letter, index + 1),
    ),
  );
}

function entrySummary(row) {
  return {
    word: row.word,
    normalizedWord: row.normalized_word,
    slug: row.slug,
    summary: row.summary,
  };
}

export function getLetterPage(letter, page) {
  const normalizedLetter = letter.toLocaleLowerCase("id-ID");
  if (!LETTER_ORDER.includes(normalizedLetter)) return null;
  const total =
    db().query("SELECT COUNT(*) AS count FROM entries WHERE letter = ?").get(normalizedLetter)
      ?.count ?? 0;
  const totalPages = pageCount(Array.from({ length: total }));
  if (page < 1 || page > totalPages)
    return { letter: normalizedLetter, page, total, totalPages, entries: [] };
  const entries = db()
    .query(
      "SELECT word, normalized_word, slug, summary FROM entries WHERE letter = ? ORDER BY normalized_word LIMIT ? OFFSET ?",
    )
    .all(normalizedLetter, WORDS_PER_PAGE, (page - 1) * WORDS_PER_PAGE)
    .map(entrySummary);
  return { letter: normalizedLetter, page, total, totalPages, entries };
}

export function getWordPage(slug) {
  return readWordPage(db(), slug);
}

export function getWordCard(slug) {
  const entry = db()
    .query(
      "SELECT id, word, normalized_word, summary, syllabifications FROM entries WHERE slug = ?",
    )
    .get(slug);
  if (!entry) return null;
  const kbbiPronunciation = db()
    .query("SELECT pronunciation FROM entry_extras WHERE entry_id = ?")
    .get(entry.id)?.pronunciation;
  const kaikki = db()
    .query("SELECT pronunciations, hyphenations FROM kaikki_entries WHERE normalized_word = ?")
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

export function getPopularWords(limit = 100) {
  return db()
    .query(
      "SELECT word, slug, frequency, root FROM entries WHERE frequency IS NOT NULL ORDER BY frequency DESC, normalized_word LIMIT ?",
    )
    .all(limit)
    .map((row) => ({ word: row.word, slug: row.slug, frequency: row.frequency, root: row.root }));
}

function isRhymeKind(kind) {
  return RHYME_KINDS.includes(kind);
}

// Hanya kunci yang diterima getRhymeGroup() yang boleh ditautkan; selain itu
// halamannya 404 (mis. singkatan satu huruf).
const RHYME_KEY_PATTERN = /^[a-z0-9]{2,}$/u;

export function getRhymeGroup(kind, key, page = 1) {
  if (!isRhymeKind(kind) || !RHYME_KEY_PATTERN.test(key)) return null;
  const total =
    db().query("SELECT COUNT(*) AS count FROM rhyme_keys WHERE kind = ? AND key = ?").get(kind, key)
      ?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / WORDS_PER_PAGE));
  if (total === 0 || page < 1 || page > totalPages) return null;
  const entries = db()
    .query(
      "SELECT e.word, e.slug, e.summary FROM (SELECT entry_id FROM rhyme_keys WHERE kind = ? AND key = ? ORDER BY frequency DESC, entry_id LIMIT ? OFFSET ?) AS k JOIN entries AS e ON e.id = k.entry_id",
    )
    .all(kind, key, WORDS_PER_PAGE, (page - 1) * WORDS_PER_PAGE)
    .map((row) => ({ word: row.word, slug: row.slug, summary: row.summary }));
  return { kind, key, page, total, totalPages, entries };
}

// Database read-only: agregasi grup rima tidak pernah berubah selama proses
// hidup, jadi cukup dihitung sekali per jenis agar halaman /rima/ tetap cepat.
const popularRhymeGroupsCache = new Map();

export function getPopularRhymeGroups(kind, limit = 24) {
  if (!isRhymeKind(kind)) return [];
  const cacheKey = `${kind}:${limit}`;
  if (!popularRhymeGroupsCache.has(cacheKey)) {
    popularRhymeGroupsCache.set(
      cacheKey,
      db()
        .query(
          "SELECT k.key, COUNT(*) AS total FROM rhyme_keys AS k JOIN entries AS e ON e.id = k.entry_id WHERE k.kind = ? GROUP BY k.key HAVING COUNT(*) > 1 ORDER BY total DESC, k.key LIMIT ?",
        )
        .all(kind, limit)
        .map((row) => ({ key: row.key, total: row.total })),
    );
  }
  return popularRhymeGroupsCache.get(cacheKey);
}

export function getWordRhymes(normalizedWord, limit = 12) {
  const rhymeQuery =
    "SELECT e.word, e.slug FROM (SELECT entry_id FROM rhyme_keys WHERE kind = ? AND key = ? ORDER BY frequency DESC, entry_id LIMIT ?) AS k JOIN entries AS e ON e.id = k.entry_id WHERE e.normalized_word != ? LIMIT ?";
  const group = (kind, key) => ({
    key,
    words: RHYME_KEY_PATTERN.test(key)
      ? db()
          .query(rhymeQuery)
          .all(kind, key, limit + 2, normalizedWord, limit)
      : [],
  });
  return {
    akhir: group("akhir", rhymeKey(normalizedWord)),
    awal: group("awal", alliterationKey(normalizedWord)),
  };
}

export function getWordGraph(slug) {
  const row = db()
    .query(
      "SELECT data, (SELECT value FROM metadata WHERE key = 'graphCorpusSentences') AS corpus_sentences FROM word_graphs WHERE slug = ?",
    )
    .get(slug);
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.data);
    return Array.isArray(parsed.nodes) && parsed.nodes.length > 0
      ? { ...parsed, corpusSentences: Number(row.corpus_sentences) || 0 }
      : null;
  } catch {
    return null;
  }
}

export function getDatabasePath() {
  return databaseFile();
}
