import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { normalizeWord } from "@tutur/shared/normalization";
import { getWordPage } from "@tutur/shared/word";
import type { Database } from "bun:sqlite";
import * as z from "zod";
import { MAX_LIMIT, SEARCH_TYPES, SearchInputError, validateSearchParams } from "./search.ts";
import type { SearchParams, SearchResult } from "./search.ts";

export const MCP_TOOLS = ["search", "get_word"];
// Batas per daftar agar satu kata populer tidak membanjiri konteks model.
const LIST_LIMIT = 30;

const textResult = (text: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text }],
  isError,
});

export function createMcp({
  db,
  searchPrepared,
  siteUrl,
}: {
  db: Database;
  searchPrepared: (params: SearchParams) => SearchResult[];
  siteUrl: string;
}) {
  const base = siteUrl.replace(/\/+$/u, "");
  const texts = (items: { text: string }[] | undefined) =>
    items?.slice(0, LIST_LIMIT).map((item) => item.text);

  function describeWord(word: string) {
    const normalized = normalizeWord(word);
    const slug = db
      .query<{ slug: string }, [string, string]>(
        "SELECT slug FROM entries WHERE normalized_word = ? UNION ALL SELECT slug FROM entries WHERE slug = ? LIMIT 1",
      )
      .get(normalized, normalized)?.slug;
    const entry = slug ? getWordPage(db, slug) : null;
    if (!entry) return null;
    const related = (kind: string) =>
      entry.related
        .filter((item) => item.kind === kind)
        .slice(0, LIST_LIMIT)
        .map((item) => item.word);
    return {
      word: entry.word,
      url: `${base}/kata/${entry.slug}/`,
      definitions: entry.definitions.map((item) => item.text),
      definitionsVI: entry.v6Definitions.map((item) => item.text),
      syllabifications: entry.syllabifications,
      pronunciation: entry.extras?.pronunciation,
      root: entry.rootWord,
      synonyms: related("Sinonim"),
      antonyms: related("Antonim"),
      standardAndNonstandard: related("Baku & nonbaku"),
      slangForms: entry.slangForms.map((item) => item.slang),
      formalForms: entry.slangTargets.map((item) => item.word),
      etymology: entry.extras?.etymology,
      etymologyRelations: entry.etymologyRelations.slice(0, LIST_LIMIT),
      wiktionary: entry.kaikkiEntries.map(({ partOfSpeech, etymology }) => ({
        partOfSpeech,
        etymology,
      })),
      examples: texts(entry.extras?.examples),
      derivations: texts(entry.extras?.derivations),
      compounds: texts(entry.extras?.compounds),
      proverbs: texts(entry.extras?.proverbs),
      idioms: texts(entry.extras?.idioms),
    };
  }

  // Galat internal (mis. SQLite) tidak diteruskan ke klien.
  function guard<T>(run: (input: T) => CallToolResult) {
    return async (input: T) => {
      try {
        return run(input);
      } catch (error) {
        if (error instanceof SearchInputError) return textResult(error.message, true);
        console.error(error);
        return textResult("Pencarian sedang tidak tersedia.", true);
      }
    };
  }

  return createMcpHandler(
    () => {
      const server = new McpServer({ name: "tutur", version: "1.0.0" });
      const annotations = { readOnlyHint: true, openWorldHint: false };
      server.registerTool(
        "search",
        {
          description:
            "Search the Tutur Indonesian dictionary: headwords, standard/nonstandard forms, synonyms, antonyms, slang, and rhymes (rima = end rhyme, rima-awal = alliteration).",
          inputSchema: z.object({
            query: z.string().min(2).max(80),
            type: z.enum(SEARCH_TYPES).default("all"),
            limit: z.number().int().min(1).max(MAX_LIMIT).default(20),
          }),
          annotations,
        },
        guard(({ query, type, limit }) => {
          const results = searchPrepared(validateSearchParams({ q: query, type, limit })).map(
            (item) => (item.url ? { ...item, url: `${base}${item.url}` } : item),
          );
          return textResult(JSON.stringify({ results }));
        }),
      );
      server.registerTool(
        "get_word",
        {
          description:
            "Get one Indonesian headword: KBBI definitions, syllables, pronunciation, synonyms, antonyms, slang forms, etymology, and examples.",
          inputSchema: z.object({ word: z.string().min(1).max(80) }),
          annotations,
        },
        guard(({ word }) => {
          const found = describeWord(word);
          return found
            ? textResult(JSON.stringify(found))
            : textResult("Word not found. Use the search tool to find the headword.", true);
        }),
      );
      return server;
    },
    // Tanpa langganan: server tidak pernah mengirim notifikasi perubahan.
    { maxSubscriptions: 0 },
  );
}
