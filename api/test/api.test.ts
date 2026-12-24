import { afterEach, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { rm } from "node:fs/promises";
import type { Hono } from "hono";
import type { PreparedData } from "@tutur/shared/types";
import { createApp } from "../src/app.ts";
import { buildDatabase } from "../src/database.ts";
import type { SearchResult } from "../src/search.ts";

type TestEnv = Record<string, string | undefined>;

interface SearchResponse {
  results: SearchResult[];
}

const fixture: PreparedData = {
  stats: {
    dictionaryRecords: 3,
    uniqueHeadwords: 3,
    slugCollisionCount: 0,
    bakuRecords: 1,
    sinonimRecords: 1,
    antonimRecords: 1,
    slangRecords: 1,
    enrichedWords: 1,
    extrasEntries: 1,
    familyRoots: 1,
    familyMembers: 1,
    etymologyRecords: 1,
    etymologyTerms: 1,
    etymologyLinkedTerms: 1,
    kaikkiRecords: 1,
    kaikkiTerms: 1,
    kaikkiEtymologyTerms: 1,
    kaikkiHyphenationTerms: 1,
  },
  entries: [
    {
      id: 1,
      word: "sakola",
      normalizedWord: "sakola",
      slug: "sakola",
      letter: "s",
      definitions: [{ id: 3, type: 1, html: "<b>sakola</b>", text: "sistem pendidikan" }],
      syllabifications: [],
      frequency: null,
      root: null,
      rootRank: null,
      extras: null,
    },
    {
      id: 2,
      word: "bahasa",
      normalizedWord: "bahasa",
      slug: "bahasa",
      letter: "b",
      definitions: [{ id: 1, type: 1, html: "<b>bahasa</b>", text: "sistem lambang bunyi" }],
      syllabifications: ["ba·ha·sa"],
      frequency: 477569,
      root: "bahasa",
      rootRank: 9,
      rootFrequency: 500000,
      extras: {
        pronunciation: null,
        etymology: null,
        examples: [{ text: "sebuah -- yang kaya", slug: null }],
        derivations: [{ text: "berbahasa", slug: null }],
        compounds: [],
        proverbs: [],
        idioms: [],
      },
    },
    {
      id: 3,
      word: "bahasa-baku",
      normalizedWord: "bahasa-baku",
      slug: "bahasa-baku",
      letter: "b",
      definitions: [
        { id: 2, type: 1, html: "<b>bahasa-baku</b>", text: "bahasa yang sesuai kaidah" },
      ],
      syllabifications: [],
      frequency: 12,
      root: null,
      rootRank: null,
      extras: null,
    },
  ],
  relations: {
    baku: [
      {
        id: 1,
        word: "praktik",
        normalizedWord: "praktik",
        wrong: "praktek",
        normalizedWrong: "praktek",
        explanation: "bentuk baku",
        clue: null,
      },
    ],
    sinonim: [
      {
        id: 1,
        word: "bahasa",
        normalizedWord: "bahasa",
        wrong: "lingo",
        normalizedWrong: "lingo",
        type: "synset",
        explanation: "padanan",
        usageA: "contoh",
        usageB: "contoh",
      },
    ],
    antonim: [
      {
        id: 1,
        word: "baik",
        normalizedWord: "baik",
        wrong: "buruk",
        normalizedWrong: "buruk",
        oppositionType: "gradabel",
        field: "umum",
        confidence: "tinggi",
        explanation: "lawan",
        usageA: "contoh",
        usageB: "contoh",
        note: null,
      },
    ],
    slang: [
      {
        id: 1,
        slang: "bhasa",
        normalizedSlang: "bhasa",
        formal: "bahasa",
        normalizedFormal: "bahasa",
        inDictionary: true,
        categories: ["abreviasi"],
      },
    ],
    etymology: [
      {
        id: 1,
        termId: "bahasa-term",
        lang: "Indonesian",
        term: "bahasa",
        normalizedTerm: "bahasa",
        relationType: "inherited_from",
        relatedTermId: "melayu-term",
        relatedLang: "Malay",
        relatedTerm: "bahasa",
        position: 0,
        groupTag: null,
        parentTag: null,
        parentPosition: null,
      },
    ],
  },
  kaikki: [
    {
      id: 1,
      word: "bahasa",
      normalizedWord: "bahasa",
      partOfSpeech: "Nomina",
      etymology: "Inherited from Malay bahasa.",
      pronunciations: ["/baˈhasa/"],
      hyphenations: ["ba·ha·sa"],
      forms: [{ text: "bahasa-bahasa", tags: ["plural"] }],
      derived: ["berbahasa"],
      synonyms: ["tuturan"],
    },
  ],
  families: [
    {
      root: "bahasa",
      rootSlug: "bahasa",
      members: [{ text: "berbahasa", slug: null, frequency: 999 }],
    },
  ],
};

let db!: Database;
let app!: Hono;
let databasePath: string | undefined;
afterEach(async () => {
  db?.close();
  if (databasePath) await rm(databasePath, { force: true });
});

function setup(
  env: TestEnv = { RATE_LIMIT_PER_MINUTE: "120", CORS_ORIGIN: "http://localhost:4321" },
  data: PreparedData = fixture,
) {
  databasePath = `/tmp/tutur-search-fixture-${process.pid}-${Math.random().toString(16).slice(2)}.sqlite`;
  buildDatabase(data, databasePath);
  db = new Database(databasePath, { readonly: true });
  app = createApp({ db, env });
}

test("exact, prefix, and relation searches return canonical URLs", async () => {
  setup();
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM entries").get()!.count,
  ).toBe(3);
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM definitions").get()!.count,
  ).toBe(3);
  expect(
    db
      .query<{ frequency: number | null }, []>(
        "SELECT frequency FROM entries WHERE slug = 'bahasa'",
      )
      .get()!.frequency,
  ).toBe(477569);
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM entry_extras").get()!.count,
  ).toBe(1);
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM etymology_relations").get()!
      .count,
  ).toBe(1);
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM kaikki_entries").get()!.count,
  ).toBe(1);
  expect(
    db
      .query<{ part_of_speech: string; etymology: string | null; forms: string }, []>(
        "SELECT part_of_speech, etymology, forms FROM kaikki_entries WHERE normalized_word = 'bahasa'",
      )
      .get(),
  ).toEqual({
    part_of_speech: "Nomina",
    etymology: "Inherited from Malay bahasa.",
    forms: JSON.stringify([{ text: "bahasa-bahasa", tags: ["plural"] }]),
  });
  expect(
    db
      .query<
        { relation_type: string; related_lang: string | null; related_term: string | null },
        []
      >(
        "SELECT relation_type, related_lang, related_term FROM etymology_relations WHERE normalized_term = 'bahasa'",
      )
      .get(),
  ).toEqual({
    relation_type: "inherited_from",
    related_lang: "Malay",
    related_term: "bahasa",
  });
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM word_families").get()!.count,
  ).toBe(1);
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM slang_relations").get()!.count,
  ).toBe(1);
  const exact = await app.request("http://localhost/api/search?q=bahasa&limit=20");
  expect(exact.status).toBe(200);
  const exactJson = await exact.json();
  expect(exactJson.results[0]).toMatchObject({
    type: "dictionary",
    slug: "bahasa",
    url: "/kata/bahasa/",
  });

  const prefix = await app.request("http://localhost/api/search?q=bahasa-b&limit=20");
  expect(prefix.status).toBe(200);
  expect((await prefix.json()).results[0].slug).toBe("bahasa-baku");

  const relation = await app.request("http://localhost/api/search?q=praktek&type=baku");
  expect(relation.status).toBe(200);
  expect((await relation.json()).results[0]).toMatchObject({
    type: "baku",
    word: "praktik",
    counterpart: "praktek",
  });
});

test("slang queries map to their formal entries", async () => {
  setup();
  const slang = await app.request("http://localhost/api/search?q=bhasa&type=slang");
  expect(slang.status).toBe(200);
  expect((await slang.json()).results[0]).toMatchObject({
    type: "slang",
    word: "bhasa",
    counterpart: "bahasa",
    url: "/kata/bahasa/",
  });
  const all = await app.request("http://localhost/api/search?q=bhasa");
  expect((await all.json()).results[0].type).toBe("slang");
});

test("equal-rank results are ordered by corpus frequency", async () => {
  setup();
  const ranked = await app.request("http://localhost/api/search?q=sistem");
  const results = (await ranked.json()).results;
  expect(results[0]).toMatchObject({ type: "dictionary", slug: "bahasa" });
  expect(results[0].slug).not.toBe("sakola");
});

test("whole-token and FTS substring paths preserve ranking", async () => {
  setup();
  const wholeToken = await app.request("http://localhost/api/search?q=sistem");
  expect((await wholeToken.json()).results[0]).toMatchObject({
    type: "dictionary",
    slug: "bahasa",
  });
  const substring = await app.request("http://localhost/api/search?q=hasa");
  expect((await substring.json()).results[0]).toMatchObject({ type: "dictionary", slug: "bahasa" });
  const ranked = await app.request("http://localhost/api/search?q=bahasa&limit=2");
  expect((await ranked.json()).results[0].slug).toBe("bahasa");
});

test("short queries use the bounded LIKE scan instead of trigram FTS", async () => {
  setup({ RATE_LIMIT_PER_MINUTE: "1000", SEARCH_CACHE_TTL: "0" });
  const twoChar = await app.request("http://localhost/api/search?q=ba");
  expect(twoChar.status).toBe(200);
  expect((await twoChar.json()).results[0]).toMatchObject({ type: "dictionary", slug: "bahasa" });
  const threeChar = await app.request("http://localhost/api/search?q=has");
  expect(threeChar.status).toBe(200);
  expect((await threeChar.json()).results[0]).toMatchObject({ type: "dictionary", slug: "bahasa" });
});

test("exact match that fills the limit skips later strategies", async () => {
  setup({ RATE_LIMIT_PER_MINUTE: "1000", SEARCH_CACHE_TTL: "0" });
  const limited = await app.request("http://localhost/api/search?q=bahasa&limit=1");
  expect(limited.status).toBe(200);
  const results = (await limited.json()).results;
  expect(results.length).toBe(1);
  expect(results[0]).toMatchObject({ type: "dictionary", slug: "bahasa" });
});

test("cached responses serve ETag/304, skip SQL on hit, and re-execute after expiry", async () => {
  databasePath = `/tmp/tutur-search-fixture-${process.pid}-${Math.random().toString(16).slice(2)}.sqlite`;
  buildDatabase(fixture, databasePath);
  db = new Database(databasePath, { readonly: true });
  let queryCount = 0;
  const countingDb = new Proxy(db, {
    get(target, prop) {
      if (prop === "query") {
        return (...args: Parameters<Database["query"]>) => {
          queryCount += 1;
          return target.query(...args);
        };
      }
      return Reflect.get(target, prop);
    },
  });
  let clock = 1_000_000;
  const cachedApp = createApp({
    db: countingDb,
    env: { RATE_LIMIT_PER_MINUTE: "1000", SEARCH_CACHE_TTL: "60000" },
    now: () => clock,
  });

  const first = await cachedApp.request("http://localhost/api/search?q=bahasa");
  expect(first.status).toBe(200);
  const etag = first.headers.get("etag");
  expect(etag).toBeTruthy();
  const payload = await first.text();
  const queriesAfterFirst = queryCount;

  const revalidated = await cachedApp.request("http://localhost/api/search?q=bahasa", {
    headers: { "if-none-match": etag! },
  });
  expect(revalidated.status).toBe(304);
  expect(revalidated.headers.get("cache-control")).toContain("max-age=60");
  expect(queryCount).toBe(queriesAfterFirst);

  clock += 61_000;
  const expired = await cachedApp.request("http://localhost/api/search?q=bahasa", {
    headers: { "if-none-match": etag! },
  });
  expect(queryCount).toBeGreaterThan(queriesAfterFirst);
  expect(expired.status).toBe(304);
  expect(await expired.text()).toBe("");
});

test("SEARCH_CACHE_TTL=0 re-executes the search on every request", async () => {
  databasePath = `/tmp/tutur-search-fixture-${process.pid}-${Math.random().toString(16).slice(2)}.sqlite`;
  buildDatabase(fixture, databasePath);
  db = new Database(databasePath, { readonly: true });
  let queryCount = 0;
  const countingDb = new Proxy(db, {
    get(target, prop) {
      if (prop === "query") {
        return (...args: Parameters<Database["query"]>) => {
          queryCount += 1;
          return target.query(...args);
        };
      }
      return Reflect.get(target, prop);
    },
  });
  const uncachedApp = createApp({
    db: countingDb,
    env: { RATE_LIMIT_PER_MINUTE: "1000", SEARCH_CACHE_TTL: "0" },
  });

  const first = await uncachedApp.request("http://localhost/api/search?q=bahasa");
  expect(first.status).toBe(200);
  await first.text();
  const queriesAfterFirst = queryCount;

  const second = await uncachedApp.request("http://localhost/api/search?q=bahasa");
  expect(second.status).toBe(200);
  await second.text();
  expect(queryCount).toBeGreaterThan(queriesAfterFirst);
});

test("x-forwarded-for is only trusted when TRUST_PROXY=1", async () => {
  setup({ RATE_LIMIT_PER_MINUTE: "1", CORS_ORIGIN: "http://localhost:4321" });
  const headers = { "x-forwarded-for": "203.0.113.10" };
  // Tanpa TRUST_PROXY, semua klien berbagi bucket "local" → permintaan kedua 429.
  expect((await app.request("http://localhost/api/search?q=bahasa", { headers })).status).toBe(200);
  expect((await app.request("http://localhost/api/search?q=bahasa", { headers })).status).toBe(429);

  const proxied = createApp({
    db,
    env: {
      RATE_LIMIT_PER_MINUTE: "1",
      CORS_ORIGIN: "http://localhost:4321",
      TRUST_PROXY: "1",
    },
  });
  const first = await proxied.request("http://localhost/api/search?q=bahasa", { headers });
  expect(first.status).toBe(200);
  const second = await proxied.request("http://localhost/api/search?q=bahasa", { headers });
  expect(second.status).toBe(429);
  const otherClient = await proxied.request("http://localhost/api/search?q=bahasa", {
    headers: { "x-forwarded-for": "198.51.100.7" },
  });
  expect(otherClient.status).toBe(200);
});

test("validation, 404, and rate limiting are explicit", async () => {
  setup({ RATE_LIMIT_PER_MINUTE: "1", CORS_ORIGIN: "http://localhost:4321" });
  expect((await app.request("http://localhost/api/search?q=a")).status).toBe(400);
  expect((await app.request("http://localhost/api/search?q=bahasa&limit=51")).status).toBe(400);
  expect((await app.request(`http://localhost/api/search?q=${"x".repeat(81)}`)).status).toBe(400);
  expect((await app.request("http://localhost/api/search?q=bahasa&type=unknown")).status).toBe(400);
  expect((await app.request("http://localhost/missing")).status).toBe(404);
  expect((await app.request("http://localhost/api/search?q=bahasa")).status).toBe(200);
  expect((await app.request("http://localhost/api/search?q=bahasa")).status).toBe(429);
});

test("database failures return a 500 response", async () => {
  const broken = createApp({
    db: {
      query() {
        throw new Error("database unavailable");
      },
    } as unknown as Database,
  });
  expect((await broken.request("http://localhost/api/search?q=bahasa")).status).toBe(500);
});

test("CORS is limited to configured origins", async () => {
  setup();
  const allowed = await app.request("http://localhost/health", {
    headers: { Origin: "http://localhost:4321" },
  });
  expect(allowed.headers.get("access-control-allow-origin")).toBe("http://localhost:4321");
  const denied = await app.request("http://localhost/health", {
    headers: { Origin: "https://other.example" },
  });
  expect(denied.headers.get("access-control-allow-origin")).toBeNull();
});

const rhymeFixture: PreparedData = {
  stats: {
    ...fixture.stats,
    dictionaryRecords: 5,
    uniqueHeadwords: 6,
  },
  entries: [
    {
      id: 1,
      word: "bahasa",
      normalizedWord: "bahasa",
      slug: "bahasa",
      letter: "b",
      definitions: [{ id: 1, type: 1, html: "<b>bahasa</b>", text: "sistem lambang bunyi" }],
      syllabifications: ["ba·ha·sa"],
      frequency: 500000,
      root: null,
      rootRank: null,
      extras: null,
      v6Definitions: [
        {
          html: "1. [n] {Ling} sistem lambang bunyi yang arbitrer",
          text: "1. [n] {Ling} sistem lambang bunyi yang arbitrer",
        },
      ],
      editions: ["IV", "VI"],
    },
    {
      id: 2,
      word: "rasa",
      normalizedWord: "rasa",
      slug: "rasa",
      letter: "r",
      definitions: [{ id: 2, type: 1, html: "<b>rasa</b>", text: "hasil kemauan" }],
      syllabifications: ["ra·sa"],
      frequency: 300000,
      root: null,
      rootRank: null,
      extras: null,
    },
    {
      id: 3,
      word: "puasa",
      normalizedWord: "puasa",
      slug: "puasa",
      letter: "p",
      definitions: [{ id: 3, type: 1, html: "<b>puasa</b>", text: "tidak makan" }],
      syllabifications: ["pu·a·sa"],
      frequency: null,
      root: null,
      rootRank: null,
      extras: null,
    },
    {
      id: 4,
      word: "baku",
      normalizedWord: "baku",
      slug: "baku",
      letter: "b",
      definitions: [{ id: 4, type: 1, html: "<b>baku</b>", text: "tetap" }],
      syllabifications: ["ba·ku"],
      frequency: 42000,
      root: null,
      rootRank: null,
      extras: null,
    },
    {
      id: 5,
      word: "bakar",
      normalizedWord: "bakar",
      slug: "bakar",
      letter: "b",
      definitions: [{ id: 5, type: 1, html: "<b>bakar</b>", text: "hanguskan" }],
      syllabifications: ["ba·kar"],
      frequency: 7000,
      root: null,
      rootRank: null,
      extras: null,
    },
    {
      id: 200001,
      word: "tifosi",
      normalizedWord: "tifosi",
      slug: "tifosi",
      letter: "t",
      definitions: [
        {
          id: 6,
          type: null,
          html: "[n] (It) {Olr} sebutan pendukung fanatik",
          text: "[n] (It) {Olr} sebutan pendukung fanatik",
        },
      ],
      syllabifications: [],
      frequency: null,
      root: null,
      rootRank: null,
      extras: null,
      editions: ["VI"],
    },
  ],
  relations: { baku: [], sinonim: [], antonim: [], slang: [], etymology: [] },
  kaikki: [],
  families: [],
};

function setupRhyme(
  env: TestEnv = { RATE_LIMIT_PER_MINUTE: "120", CORS_ORIGIN: "http://localhost:4321" },
) {
  setup(env, rhymeFixture);
}

test("rhyme search returns the end-rhyme group ordered by corpus frequency", async () => {
  setupRhyme();
  expect(
    db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM rhyme_keys").get()!.count,
  ).toBe(12);
  const response = await app.request("http://localhost/api/search?q=bahasa&type=rima&limit=20");
  expect(response.status).toBe(200);
  const json = (await response.json()) as SearchResponse;
  expect(json.results).toHaveLength(2);
  expect(json.results.map((item) => item.word)).toEqual(["rasa", "puasa"]);
  expect(json.results[0]).toMatchObject({
    type: "rima",
    slug: "rasa",
    url: "/kata/rasa/",
    summary: "hasil kemauan",
  });
});

test("alliteration search returns the start-rhyme group ordered by corpus frequency", async () => {
  setupRhyme();
  const response = await app.request("http://localhost/api/search?q=bahasa&type=rima-awal");
  expect(response.status).toBe(200);
  const json = (await response.json()) as SearchResponse;
  expect(json.results.map((item) => item.word)).toEqual(["baku", "bakar"]);
  expect(json.results[0].type).toBe("rima-awal");
});

test("rhyme queries without a matching group return an empty result set", async () => {
  setupRhyme();
  const response = await app.request("http://localhost/api/search?q=zzqx&type=rima");
  expect(response.status).toBe(200);
  expect((await response.json()).results).toEqual([]);
});

test("rhyme search shares validation and cache keying with the main search", async () => {
  setupRhyme();
  const tooShort = await app.request("http://localhost/api/search?q=b&type=rima");
  expect(tooShort.status).toBe(400);
  const invalidType = await app.request("http://localhost/api/search?q=bahasa&type=rima-lain");
  expect(invalidType.status).toBe(400);
  const rhyme = await app.request("http://localhost/api/search?q=bahasa&type=rima");
  const dictionary = await app.request("http://localhost/api/search?q=bahasa&type=dictionary");
  expect(rhyme.status).toBe(200);
  expect(dictionary.status).toBe(200);
  const rhymeJson = await rhyme.json();
  const dictionaryJson = await dictionary.json();
  expect(rhymeJson.results[0].type).toBe("rima");
  expect(dictionaryJson.results[0].type).toBe("dictionary");
});

test("API is publicly accessible when CORS_ORIGIN is unset or a wildcard", async () => {
  setup({});
  const unconfigured = await app.request("http://localhost/health", {
    headers: { Origin: "https://someone-else.example" },
  });
  expect(unconfigured.headers.get("access-control-allow-origin")).toBe("*");
  setup({ CORS_ORIGIN: "*" });
  const wildcard = await app.request("http://localhost/api/search?q=bahasa", {
    headers: { Origin: "https://someone-else.example" },
  });
  expect(wildcard.headers.get("access-control-allow-origin")).toBe("*");
  const preflight = await app.request("http://localhost/api/search?q=bahasa", {
    method: "OPTIONS",
    headers: {
      Origin: "https://someone-else.example",
      "Access-Control-Request-Method": "GET",
    },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
});

test("KBBI VI definitions are stored with an edition marker", async () => {
  setupRhyme();
  const rows = db
    .query<{ edition: string }, []>(
      "SELECT edition, definition_text FROM definitions WHERE entry_id = (SELECT id FROM entries WHERE slug = 'bahasa') ORDER BY edition",
    )
    .all();
  expect(rows).toHaveLength(2);
  expect(rows[0].edition).toBe("IV");
  expect(rows[1].edition).toBe("VI");
  // Ringkasan pencarian tetap memakai definisi IV.
  const search = await app.request("http://localhost/api/search?q=bahasa&type=dictionary");
  const json = await search.json();
  expect(json.results[0].summary).toBe("sistem lambang bunyi");
});

test("v6-only headwords are searchable and rhyme-enabled", async () => {
  setupRhyme();
  const search = await app.request("http://localhost/api/search?q=tifosi&type=dictionary");
  expect(search.status).toBe(200);
  const json = await search.json();
  expect(json.results).toHaveLength(1);
  expect(json.results[0]).toMatchObject({
    type: "dictionary",
    slug: "tifosi",
    summary: "[n] (It) {Olr} sebutan pendukung fanatik",
  });
  const rhymeRows = db
    .query<{ kind: string }, []>(
      "SELECT kind FROM rhyme_keys WHERE entry_id = (SELECT id FROM entries WHERE slug = 'tifosi')",
    )
    .all();
  expect(rhymeRows.map((row) => row.kind).sort()).toEqual(["akhir", "awal"]);
});

test("serves the search and get_word tools over MCP", async () => {
  await buildDatabase(fixture, "test-mcp.sqlite");
  const db = new Database("test-mcp.sqlite", { readonly: true });
  try {
    const app = createApp({ db, env: { RATE_LIMIT_PER_MINUTE: "5" } });
    const post = (body: string) =>
      app.request("/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body,
      });
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await post(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      );
      expect(response.status).toBe(200);
      const raw = await response.text();
      return JSON.parse(/^data: (.*)$/mu.exec(raw)?.[1] ?? raw).result;
    };

    const word = await call("get_word", { word: "  Bahasa " });
    expect(JSON.parse(word.content[0].text)).toMatchObject({
      word: "bahasa",
      url: "https://tutur.taratsa.id/kata/bahasa/",
      definitions: ["sistem lambang bunyi"],
      derivations: ["berbahasa"],
    });
    expect((await call("get_word", { word: "tidakada" })).isError).toBe(true);
    const found = await call("search", { query: "bahasa", type: "dictionary" });
    expect(JSON.parse(found.content[0].text).results[0].url).toBe(
      "https://tutur.taratsa.id/kata/bahasa/",
    );

    expect((await post("[]")).status).toBe(400);
    expect((await post("x".repeat(70_000))).status).toBe(413);
    await post("{");
    expect((await app.request("/api/search?q=bahasa")).status).toBe(429);
  } finally {
    db.close();
    await rm("test-mcp.sqlite", { force: true });
  }
});

test("reports API usage to Umami without the search text and survives its outage", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
  try {
    const db = new Database(":memory:");
    const env = { UMAMI_URL: "https://umami.test", UMAMI_WEBSITE_ID: "site", TRUST_PROXY: "1" };
    const app = createApp({ db, env });
    const invalid = await app.request("/api/search?q=rahasia&type=bocor", {
      headers: { "x-forwarded-for": "203.0.113.7" },
    });
    expect(invalid.status).toBe(400);
    await app.request("/health");
    await app.request("/api/search", { method: "OPTIONS" });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://umami.test/api/send");
    const body = init?.body;
    if (typeof body !== "string") throw new Error("fetch was called without a string body");
    expect(body).not.toContain("rahasia");
    expect(body).not.toContain("bocor");
    expect(JSON.parse(body).payload).toMatchObject({
      website: "site",
      ip: "203.0.113.7",
      data: { type: "invalid", status: 400, source: "client" },
    });

    await createApp({ db, env: {} }).request("/api/search?q=a&type=bocor");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    db.close();
  } finally {
    fetchSpy.mockRestore();
    warnSpy.mockRestore();
  }
});
