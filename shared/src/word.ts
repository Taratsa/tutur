import type { Database } from "bun:sqlite";

export interface WordLink {
  word: string;
  slug: string;
}

export interface LinkedText {
  text: string;
  slug: string | null;
}

export interface WordIndexTiers {
  /** Reference-only variants that permanently redirect to their canonical headword. */
  redirects: Map<string, string>;
  /** Reference-only entries without a resolvable target: noindex,follow. */
  noindex: Set<string>;
  /** Thin entries kept out of the word sitemaps (still indexable via internal links). */
  unlisted: Set<string>;
}

const CROSS_REFERENCE_PATTERN = /^(?:bentuk tidak baku dari|lihat)\s+([^\[\]()\n;]{1,60})$/iu;
const REDIRECT_MAX_PRIMARY_DEFINITION = 80;
const THIN_DEFINITION_LENGTH = 40;

interface TierEntryRow {
  id: number;
  word: string;
  normalized_word: string;
  slug: string;
}

interface TierDefinitionRow {
  entry_id: number;
  edition: string | null;
  definition_html: string;
  definition_text: string;
  entry_type: number | null;
}

// Meniru dedupeDefinitions(): versi bermarkup (tipe != 2) menang atas teks polos.
function renderedDefinitionLength(
  primary: readonly TierDefinitionRow[],
  v6: readonly TierDefinitionRow[],
): number {
  const marked = primary.filter((definition) => definition.entry_type !== 2);
  const source = marked.length > 0 ? marked : primary;
  const seen = new Set<string>();
  let total = 0;
  for (const definition of source) {
    if (seen.has(definition.definition_html)) continue;
    seen.add(definition.definition_html);
    total += definition.definition_text.trim().length;
  }
  for (const definition of v6) total += definition.definition_text.trim().length;
  return total;
}

/**
 * Memisahkan entri kata menjadi tiga tier SEO:
 * - rujukan murni ("lihat X", "bentuk tidak baku dari X") dialihkan 301 ke X;
 * - rujukan tanpa target yang dapat diresolusi diberi noindex,follow;
 * - entri tipis (definisi pendek tanpa pengayaan) tidak dikirim lewat sitemap.
 */
export function computeWordIndexTiers(db: Database): WordIndexTiers {
  const entries = db
    .query<TierEntryRow, []>("SELECT id, word, normalized_word, slug FROM entries")
    .all();
  const slugByTerm = new Map<string, string>();
  const slugByWord = new Map<string, string>();
  for (const entry of entries) {
    slugByTerm.set(entry.normalized_word, entry.slug);
    slugByWord.set(entry.word.toLocaleLowerCase("id-ID"), entry.slug);
  }

  const definitions = db
    .query<TierDefinitionRow, []>(
      "SELECT entry_id, edition, definition_html, definition_text, entry_type FROM definitions ORDER BY entry_id, ordinal",
    )
    .all();
  const byEntry = new Map<number, { primary: TierDefinitionRow[]; v6: TierDefinitionRow[] }>();
  for (const definition of definitions) {
    const group = byEntry.get(definition.entry_id) ?? { primary: [], v6: [] };
    if (definition.edition === "VI") group.v6.push(definition);
    else group.primary.push(definition);
    byEntry.set(definition.entry_id, group);
  }

  const resolveTarget = (raw: string): string | null => {
    const base = raw
      .trim()
      .toLocaleLowerCase("id-ID")
      .replace(/\s+/gu, " ")
      .replace(/[.,;:]+$/u, "");
    for (const candidate of [base, base.replace(/^\d+\s*/u, "").trim()]) {
      if (!candidate) continue;
      const slug = slugByTerm.get(candidate) ?? slugByWord.get(candidate);
      if (slug) return slug;
    }
    return null;
  };

  const drafts = new Map<string, string>();
  const unresolvedStubs = new Set<string>();
  for (const entry of entries) {
    const group = byEntry.get(entry.id);
    if (!group) continue;
    const v6Texts = group.v6.map((definition) => definition.definition_text.trim()).filter(Boolean);
    if (v6Texts.length === 0) continue;
    const targets: string[] = [];
    let stub = true;
    for (const text of v6Texts) {
      const match = CROSS_REFERENCE_PATTERN.exec(text);
      if (!match) {
        stub = false;
        break;
      }
      targets.push(match[1].trim());
    }
    if (!stub) continue;
    const primaryMax = Math.max(
      0,
      ...group.primary.map((definition) => definition.definition_text.trim().length),
    );
    if (primaryMax > REDIRECT_MAX_PRIMARY_DEFINITION) continue;
    const resolved = targets.map(resolveTarget);
    if (
      resolved.every((slug): slug is string => Boolean(slug)) &&
      new Set(resolved).size === 1 &&
      resolved[0] !== entry.slug
    )
      drafts.set(entry.slug, resolved[0]);
    else unresolvedStubs.add(entry.slug);
  }

  const finalTarget = (slug: string): string | null => {
    let current = slug;
    const seen = new Set<string>();
    while (drafts.has(current)) {
      if (seen.has(current)) return null;
      seen.add(current);
      current = drafts.get(current)!;
    }
    return current === slug ? null : current;
  };
  const redirects = new Map<string, string>();
  for (const slug of drafts.keys()) {
    const target = finalTarget(slug);
    if (target) redirects.set(slug, target);
  }

  const enriched = new Set<number>();
  for (const row of db
    .query<{ entry_id: number }, []>(
      `SELECT entry_id FROM entry_extras
       WHERE COALESCE(TRIM(pronunciation), '') <> ''
          OR COALESCE(TRIM(etymology), '') <> ''
          OR examples NOT IN ('[]', '')
          OR derivations NOT IN ('[]', '')
          OR compounds NOT IN ('[]', '')
          OR proverbs NOT IN ('[]', '')
          OR idioms NOT IN ('[]', '')
          OR variants NOT IN ('[]', '')`,
    )
    .all())
    enriched.add(row.entry_id);
  for (const row of db
    .query<{ id: number }, []>("SELECT e.id FROM entries e JOIN word_graphs g ON g.slug = e.slug")
    .all())
    enriched.add(row.id);
  const kaikkiTerms = new Set(
    db
      .query<{ normalized_word: string }, []>("SELECT DISTINCT normalized_word FROM kaikki_entries")
      .all()
      .map((row) => row.normalized_word),
  );
  const etymologyTerms = new Set(
    db
      .query<{ normalized_term: string }, []>(
        "SELECT DISTINCT normalized_term FROM etymology_relations",
      )
      .all()
      .map((row) => row.normalized_term),
  );

  const noindex = new Set<string>();
  const unlisted = new Set<string>();
  for (const entry of entries) {
    if (redirects.has(entry.slug)) continue;
    if (unresolvedStubs.has(entry.slug)) {
      noindex.add(entry.slug);
      continue;
    }
    const group = byEntry.get(entry.id);
    if (!group) continue;
    if (
      enriched.has(entry.id) ||
      kaikkiTerms.has(entry.normalized_word) ||
      etymologyTerms.has(entry.normalized_word)
    )
      continue;
    if (renderedDefinitionLength(group.primary, group.v6) < THIN_DEFINITION_LENGTH)
      unlisted.add(entry.slug);
  }

  return { redirects, noindex, unlisted };
}

interface EntryRow {
  id: number;
  word: string;
  normalized_word: string;
  slug: string;
  letter: string;
  summary: string;
  frequency: number | null;
  root: string | null;
  root_rank: number | null;
  syllabifications: string;
}

interface DefinitionRow {
  ordinal: number;
  definition_html: string;
  definition_text: string;
  entry_type: number | null;
  edition: string | null;
}

type ExtrasRow = Record<
  "examples" | "derivations" | "compounds" | "proverbs" | "idioms" | "variants",
  string
> & { pronunciation: string | null; etymology: string | null };

function parseList(value: string | null): unknown[] {
  try {
    const parsed = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseCategories(value: string | null): string[] {
  return parseList(value).filter((item): item is string => typeof item === "string" && item !== "");
}

function parseKaikkiForms(value: string): { text: string; tags: string[] }[] {
  return parseList(value).flatMap((item) => {
    if (!item || typeof item !== "object" || !("text" in item)) return [];
    const { text } = item;
    if (typeof text !== "string" || !text) return [];
    const tags = "tags" in item && Array.isArray(item.tags) ? item.tags : [];
    return [{ text, tags: tags.filter((tag): tag is string => typeof tag === "string" && !!tag) }];
  });
}

function relatedWords(db: Database, slug: string) {
  const relations = [
    ["baku_relations", "wrong", "wrong_slug", "Baku & nonbaku"],
    ["synonym_relations", "counterpart", "counterpart_slug", "Sinonim"],
    ["antonym_relations", "counterpart", "counterpart_slug", "Antonim"],
  ] as const;
  const related = new Map<string, WordLink & { kind: string }>();
  for (const [table, otherWord, otherSlug, kind] of relations) {
    for (const row of db
      .query<Record<string, string>, [string, string]>(
        `SELECT word, ${otherWord}, word_slug, ${otherSlug} FROM ${table} WHERE word_slug = ? OR ${otherSlug} = ?`,
      )
      .all(slug, slug)) {
      const left = row.word_slug === slug;
      const word = (left ? row[otherWord] : row.word)!;
      const target = left ? row[otherSlug] : row.word_slug;
      if (target && target !== slug) related.set(`${target}:${kind}`, { word, slug: target, kind });
    }
  }
  return [...related.values()].sort(
    (left, right) =>
      left.word.localeCompare(right.word, "id") || left.kind.localeCompare(right.kind, "id"),
  );
}

export function getWordPage(db: Database, slug: string) {
  const entry = db
    .query<EntryRow, [string]>(
      "SELECT id, word, normalized_word, slug, letter, summary, frequency, root, root_rank, syllabifications FROM entries WHERE slug = ?",
    )
    .get(slug);
  if (!entry) return null;
  const definitions = db
    .query<DefinitionRow, [number]>(
      "SELECT ordinal, definition_html, definition_text, entry_type, edition FROM definitions WHERE entry_id = ? ORDER BY ordinal",
    )
    .all(entry.id)
    .map((definition) => ({
      ordinal: definition.ordinal,
      html: definition.definition_html,
      text: definition.definition_text,
      type: definition.entry_type,
      edition: definition.edition ?? "IV",
    }));
  const ivDefinitions = definitions.filter((definition) => definition.edition !== "VI");
  const v6Definitions = definitions.filter((definition) => definition.edition === "VI");
  const etymologyRelations = db
    .query<Record<"relation_type" | "related_lang" | "related_term", string>, [string]>(
      "SELECT relation_type, related_lang, related_term FROM etymology_relations WHERE normalized_term = ? AND substr(relation_type, 1, 6) != 'group_' ORDER BY id",
    )
    .all(entry.normalized_word)
    .map((relation) => ({
      relationType: relation.relation_type,
      relatedLang: relation.related_lang,
      relatedTerm: relation.related_term,
    }));
  const kaikkiEntries = db
    .query<Record<string, string>, [string]>(
      "SELECT part_of_speech, etymology, pronunciations, hyphenations, forms, derived, synonyms FROM kaikki_entries WHERE normalized_word = ? ORDER BY id",
    )
    .all(entry.normalized_word)
    .map((row) => ({
      partOfSpeech: row.part_of_speech!,
      etymology: row.etymology,
      pronunciations: parseCategories(row.pronunciations!),
      hyphenations: parseCategories(row.hyphenations!),
      forms: parseKaikkiForms(row.forms!),
      derived: parseCategories(row.derived!),
      synonyms: parseCategories(row.synonyms!),
    }));
  const previous = db
    .query<WordLink, [string]>(
      "SELECT word, slug FROM entries WHERE normalized_word < ? ORDER BY normalized_word DESC LIMIT 1",
    )
    .get(entry.normalized_word);
  const next = db
    .query<WordLink, [string]>(
      "SELECT word, slug FROM entries WHERE normalized_word > ? ORDER BY normalized_word LIMIT 1",
    )
    .get(entry.normalized_word);
  const rootEntry = entry.root
    ? db
        .query<WordLink, [string]>("SELECT word, slug FROM entries WHERE normalized_word = ?")
        .get(entry.root)
    : null;
  const extras = db
    .query<ExtrasRow, [number]>(
      "SELECT pronunciation, etymology, examples, derivations, compounds, proverbs, idioms, variants FROM entry_extras WHERE entry_id = ?",
    )
    .get(entry.id);
  const slangForms = entry.slug
    ? db
        .query<Record<"slang" | "formal" | "categories", string>, [string]>(
          "SELECT slang, formal, categories FROM slang_relations WHERE formal_slug = ? ORDER BY LENGTH(slang), slang LIMIT 12",
        )
        .all(entry.slug)
        .map((row) => ({
          slang: row.slang,
          formal: row.formal,
          categories: parseCategories(row.categories),
        }))
    : [];
  const slangTargets = db
    .query<Record<"formal" | "formal_slug", string>, [string, string]>(
      "SELECT formal, formal_slug FROM slang_relations WHERE normalized_slang = ? AND formal_slug IS NOT NULL AND formal_slug != ? ORDER BY formal LIMIT 6",
    )
    .all(entry.normalized_word, entry.slug)
    .map((row) => ({ word: row.formal, slug: row.formal_slug }));
  const family = entry.root
    ? db
        .query<{ member: string; member_slug: string; frequency: number }, [string, string]>(
          "SELECT member, member_slug, frequency FROM word_families WHERE normalized_root = ? AND normalized_member != ? ORDER BY frequency DESC, member LIMIT 18",
        )
        .all(entry.root, entry.normalized_word)
        .map((row) => ({ word: row.member, slug: row.member_slug, frequency: row.frequency }))
    : [];
  return {
    ...entry,
    normalizedWord: entry.normalized_word,
    rootRank: entry.root_rank,
    syllabifications: parseCategories(entry.syllabifications),
    rootWord: rootEntry?.word ?? null,
    rootSlug: rootEntry?.slug ?? null,
    definitions: ivDefinitions,
    v6Definitions,
    etymologyRelations,
    kaikkiEntries,
    extras: extras
      ? {
          pronunciation: extras.pronunciation,
          etymology: extras.etymology,
          examples: parseList(extras.examples) as LinkedText[],
          derivations: parseList(extras.derivations) as LinkedText[],
          compounds: parseList(extras.compounds) as LinkedText[],
          proverbs: parseList(extras.proverbs) as LinkedText[],
          idioms: parseList(extras.idioms) as LinkedText[],
          variants: parseList(extras.variants) as LinkedText[],
        }
      : null,
    slangForms,
    slangTargets,
    family,
    related: relatedWords(db, entry.slug),
    previous,
    next,
  };
}
