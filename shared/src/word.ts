import type { Database } from "bun:sqlite";

export interface WordLink {
  word: string;
  slug: string;
}

export interface LinkedText {
  text: string;
  slug: string | null;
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
