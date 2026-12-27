import { Database } from "bun:sqlite";
import { join, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import type { PreparedData } from "../shared/src/types.ts";
import { computeWordIndexTiers } from "../shared/src/word.ts";

const root = resolve(new URL("../", import.meta.url).pathname);
const uiDirectory = join(root, "ui");
const port = Number(process.env.SSR_TEST_PORT ?? 43921);
const base = (process.env.BASE_PATH || "/").replace(/\/+$/u, "");
const origin = `http://127.0.0.1:${port}`;
const requestPath = (path: string): string => `${origin}${base}${path === "/" ? "/" : path}`;
const data = JSON.parse(
  await readFile(join(root, "build", "data", "site.json"), "utf8"),
) as PreparedData;
const db = new Database(resolve(root, process.env.SEARCH_DB_PATH ?? "api/data/search.sqlite"), {
  readonly: true,
  create: false,
});
const dbSlugs = new Set(
  db
    .query<{ slug: string }, []>("SELECT slug FROM entries")
    .all()
    .map((row) => row.slug),
);
const graphCorpusSentences = Number(
  db
    .query<{ value: string }, []>("SELECT value FROM metadata WHERE key = 'graphCorpusSentences'")
    .get()?.value ?? 0,
);
const largestRhymeGroup = db
  .query<{ kind: string; key: string }, []>(
    "SELECT kind, key FROM rhyme_keys GROUP BY kind, key HAVING COUNT(*) >= 2 ORDER BY COUNT(*) DESC LIMIT 1",
  )
  .get();
const wordTiers = computeWordIndexTiers(db);
db.close();

if (
  dbSlugs.size !== data.stats.uniqueHeadwords ||
  [...data.entries].some((entry) => !dbSlugs.has(entry.slug))
) {
  throw new Error("SSR database and prepared word routes do not contain the same slugs");
}

const child = Bun.spawn(["bun", "dist/server/entry.mjs"], {
  cwd: uiDirectory,
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(port),
    SEARCH_DB_PATH: process.env.SEARCH_DB_PATH ?? "../api/data/search.sqlite",
  },
  stdout: "ignore",
  stderr: "ignore",
});

async function get(path: string): Promise<Response> {
  return fetch(requestPath(path), { redirect: "manual" });
}

let wordResponse: Response | undefined;
try {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      wordResponse = await get("/kata/bahasa/");
      break;
    } catch {
      await Bun.sleep(100);
    }
  }
  if (!wordResponse) throw new Error("SSR server did not start");
  const wordHtml = await wordResponse.text();
  // Definisi tetap terbaca penuh tanpa JavaScript. Island graf kata boleh
  // di-hydrate, tetapi island pencarian (bundle terberat) tidak boleh ikut.
  if (
    wordResponse.status !== 200 ||
    !/<html lang="id">/u.test(wordHtml) ||
    !/<title>Arti kata bahasa/u.test(wordHtml) ||
    !/<meta name="description" content="[^"]+"/u.test(wordHtml) ||
    !/<link rel="canonical" href="[^"]+\/kata\/bahasa\//u.test(wordHtml) ||
    (wordHtml.match(/<h1>/gu) || []).length !== 1 ||
    !/<h1>bahasa<\/h1>/u.test(wordHtml) ||
    !/<ol class="definitions">[\s\S]*<li>/u.test(wordHtml) ||
    !wordHtml.includes(
      `dalam ${new Intl.NumberFormat("id-ID").format(graphCorpusSentences)} kalimat korpus`,
    ) ||
    /SearchIsland/u.test(wordHtml) ||
    (wordHtml.match(/<script[^>]+type="module"/gu) || []).length > 1
  ) {
    throw new Error(
      "Representative SSR word page is missing SEO, definition, or JS-disabled content",
    );
  }
  if (!wordResponse.headers.get("cache-control")?.includes("s-maxage=604800"))
    throw new Error("Word response is missing its shared-cache policy");

  const home = await get("/");
  const homeHtml = await home.text();
  const jakartaDate = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dailyWordSlug = homeHtml.match(
    /<aside class="[^"]*home-word-of-day--hero[^"]*"[\s\S]*?href="[^"]*\/kata\/([^"/]+)\/"/u,
  )?.[1];
  if (
    home.status !== 200 ||
    !/<h1>Cari arti kata\.<\/h1>/u.test(homeHtml) ||
    !homeHtml.includes(`<time datetime="${jakartaDate}">`) ||
    !homeHtml.includes("home-word-of-day--mobile") ||
    !/<meta property="og:image" content="https?:\/\/[^"]+\/og-home\.png">/u.test(homeHtml) ||
    !homeHtml.includes('<meta property="og:image:width" content="1200">') ||
    !homeHtml.includes('<meta property="og:image:height" content="630">') ||
    !homeHtml.includes('<meta property="og:site_name" content="Tutur">') ||
    !homeHtml.includes('<meta property="og:locale" content="id_ID">') ||
    !/<meta name="twitter:site" content="[^"]+">/u.test(homeHtml) ||
    !homeHtml.includes('<link rel="apple-touch-icon" sizes="180x180"') ||
    !homeHtml.includes('<link rel="manifest"') ||
    !homeHtml.includes('type="application/ld+json"') ||
    !dailyWordSlug ||
    !dbSlugs.has(dailyWordSlug)
  )
    throw new Error("SSR home page is missing today's linked word");
  const homeImage = await get("/og-home.png");
  const homeImageBytes = (await homeImage.arrayBuffer()).byteLength;
  if (
    homeImage.status !== 200 ||
    homeImage.headers.get("content-type") !== "image/png" ||
    homeImageBytes >= 500_000
  ) {
    throw new Error("Homepage social image is not served locally as an optimized PNG");
  }

  const enriched = await get("/kata/abu/");
  const enrichedHtml = await enriched.text();
  if (
    enriched.status !== 200 ||
    !/Frekuensi korpus/u.test(enrichedHtml) ||
    !/Keluarga kata/u.test(enrichedHtml) ||
    !/Contoh penggunaan/u.test(enrichedHtml) ||
    !/Peribahasa dan kiasan/u.test(enrichedHtml) ||
    !/Gabungan kata/u.test(enrichedHtml)
  )
    throw new Error(
      "Enriched word page is missing corpus frequency, family, or v6 extras sections",
    );

  const etymology = await get("/kata/adat/");
  const etymologyHtml = await etymology.text();
  if (
    etymology.status !== 200 ||
    !/<h2 id="etymology-title">Etimologi<\/h2>/u.test(etymologyHtml) ||
    !/Wiktionary/u.test(etymologyHtml) ||
    !/Berakar pada/u.test(etymologyHtml) ||
    !/<h2 id="kaikki-title">Data leksikal<\/h2>/u.test(etymologyHtml) ||
    !/Wiktextract/u.test(etymologyHtml) ||
    !/Pemenggalan/u.test(etymologyHtml) ||
    !/Pelafalan/u.test(etymologyHtml) ||
    !/Kaikki · IPA/u.test(etymologyHtml)
  )
    throw new Error("Etymology word page is missing structured source relations or Kaikki data");

  const kaikki = await get("/kata/tesaurus/");
  const kaikkiHtml = await kaikki.text();
  if (
    kaikki.status !== 200 ||
    !/<h2 id="kaikki-title">Data leksikal<\/h2>/u.test(kaikkiHtml) ||
    !/Borrowed from Dutch thesaurus/u.test(kaikkiHtml) ||
    !/te·sau·rus/u.test(kaikkiHtml) ||
    !/Kaikki · IPA/u.test(kaikkiHtml)
  )
    throw new Error("Kaikki enrichment is missing from the tesaurus word page");

  const slangPage = await get("/kata/banget/");
  const slangHtml = await slangPage.text();
  if (slangPage.status !== 200 || !/Bentuk slang/u.test(slangHtml) || !/>bgt</u.test(slangHtml))
    throw new Error("Slang-aware word page is missing its slang form section");

  const populer = await get("/populer/");
  const populerHtml = await populer.text();
  if (
    populer.status !== 200 ||
    !/Kata paling sering dipakai/u.test(populerHtml) ||
    (populerHtml.match(/href="[^"]*\/kata\//gu) || []).length < 50
  )
    throw new Error("Popular words page is missing its ranked word list");

  const missing = await get("/kata/not-a-real-kbbi-slug/");
  if (missing.status !== 404)
    throw new Error(`Unknown word returned ${missing.status} instead of 404`);

  const wordHtmlHasRhymes = /Kata berima/u.test(wordHtml);
  const v6Entry = data.entries.find((entry) => (entry.editions ?? []).includes("VI"));
  if (!v6Entry) throw new Error("Prepared data has no KBBI VI entries");
  const v6Page = await get(`/kata/${v6Entry.slug}/`);
  const v6PageHtml = await v6Page.text();
  if (
    v6Page.status !== 200 ||
    !/>KBBI VI<\/span>/u.test(v6PageHtml) ||
    !/<ol class="definitions">/u.test(v6PageHtml)
  )
    throw new Error("KBBI VI entry page is missing its VI definitions section");
  const v6OnlyEntry = data.entries.find(
    (entry) => entry.editions?.length === 1 && entry.editions[0] === "VI",
  );
  if (v6OnlyEntry) {
    const v6OnlyPage = await get(`/kata/${v6OnlyEntry.slug}/`);
    if (v6OnlyPage.status !== 200 || !/Entri KBBI Edisi VI/u.test(await v6OnlyPage.text()))
      throw new Error("Pure KBBI VI entry is missing its edition marker");
  }
  const ivWithV6 = data.entries.find(
    (entry) => (entry.editions ?? []).includes("IV") && (entry.editions ?? []).includes("VI"),
  );
  if (ivWithV6) {
    const dualPage = await get(`/kata/${ivWithV6.slug}/`);
    const dualHtml = await dualPage.text();
    if (
      dualPage.status !== 200 ||
      /Arti versi VI/u.test(dualHtml) ||
      !/Makna bertanda/u.test(dualHtml) ||
      !/>KBBI VI<\/span>/u.test(dualHtml) ||
      !/Definisi/u.test(dualHtml)
    )
      throw new Error("Dual-edition word page no longer merges VI definitions into one list");
  }
  const rimaLanding = await get("/rima/");
  const rimaLandingHtml = await rimaLanding.text();
  if (
    rimaLanding.status !== 200 ||
    !/Rima akhir/u.test(rimaLandingHtml) ||
    !/Rima awal/u.test(rimaLandingHtml) ||
    (rimaLandingHtml.match(/chip-list/gu) || []).length < 2
  )
    throw new Error("Rhyme landing page is missing its kind sections or group chips");
  if (!largestRhymeGroup) throw new Error("Prepared database has no rhyme groups");
  const rimaGroupPath = `/rima/${largestRhymeGroup.kind}/${largestRhymeGroup.key}/`;
  const rimaGroup = await get(rimaGroupPath);
  const rimaGroupHtml = await rimaGroup.text();
  if (
    rimaGroup.status !== 200 ||
    !/<ol class="alphabet-word-list">/u.test(rimaGroupHtml) ||
    !rimaGroupHtml.includes(rimaGroupPath) ||
    (rimaGroupHtml.match(/<li>/gu) || []).length < 2
  )
    throw new Error("Rhyme group page is missing its word list");
  const rimaUppercase = await get(
    `/rima/${largestRhymeGroup.kind}/${largestRhymeGroup.key.toUpperCase()}/`,
  );
  if (
    ![301, 308].includes(rimaUppercase.status) ||
    !rimaUppercase.headers.get("location")?.endsWith(rimaGroupPath)
  )
    throw new Error("Uppercase rhyme URL was not redirected");
  const rimaFormSubmit = await get("/rima/?q=bahasa");
  if (
    ![301, 308].includes(rimaFormSubmit.status) ||
    !rimaFormSubmit.headers.get("location")?.endsWith("/rima/akhir/asa/")
  )
    throw new Error("Rhyme landing form did not redirect to the computed rhyme group");
  if (!wordHtmlHasRhymes) throw new Error("Representative word page is missing its rhyme section");

  const alphabet = await get("/huruf/a/");
  if (alphabet.status !== 200 || !/<ol class="alphabet-word-list">/u.test(await alphabet.text()))
    throw new Error("Alphabet SSR page failed");
  const firstPage = await get("/huruf/a/1/");
  if (
    ![301, 308].includes(firstPage.status) ||
    !firstPage.headers.get("location")?.endsWith("/huruf/a/")
  )
    throw new Error("Duplicate first alphabet URL was not redirected");
  const uppercaseLetter = await get("/huruf/A/");
  if (
    ![301, 308].includes(uppercaseLetter.status) ||
    !uppercaseLetter.headers.get("location")?.endsWith("/huruf/a/")
  )
    throw new Error("Uppercase alphabet URL was not redirected");

  const llmsResponse = await get("/llms.txt");
  if (
    llmsResponse.status !== 200 ||
    !llmsResponse.headers.get("content-type")?.startsWith("text/plain")
  )
    throw new Error("llms.txt is not served as text/plain");
  for (const [, url] of (await llmsResponse.text()).matchAll(/\]\((https?:\/\/[^)]+)\)/gu)) {
    const pathname = new URL(url).pathname.slice(base.length) || "/";
    const response = await get(pathname);
    if (response.status !== 200)
      throw new Error(`llms.txt links to ${pathname} (${response.status})`);
  }
  const openSearchResponse = await get("/opensearch.xml");
  if (
    openSearchResponse.status !== 200 ||
    !openSearchResponse.headers
      .get("content-type")
      ?.startsWith("application/opensearchdescription+xml")
  )
    throw new Error("opensearch.xml is not served with the OpenSearch media type");
  const openSearch = await openSearchResponse.text();
  if (
    !/<OpenSearchDescription xmlns="http:\/\/a9\.com\/-\/spec\/opensearch\/1\.1\/">/u.test(
      openSearch,
    ) ||
    !/<ShortName>[^<]{1,16}<\/ShortName>/u.test(openSearch) ||
    !/<Url type="text\/html"[^>]+template="[^"]*\/search\/\?q=\{searchTerms\}"/u.test(openSearch)
  )
    throw new Error("opensearch.xml is not a valid OpenSearch description");

  const sitemapIndexResponse = await get("/sitemap-index.xml");
  const sitemapIndex = await sitemapIndexResponse.text();
  if (sitemapIndexResponse.status !== 200) throw new Error("Sitemap index failed");
  const locations = (source: string): string[] =>
    [...source.matchAll(/<loc>(.*?)<\/loc>/gu)].map((match) => {
      const value = match[1]
        .replaceAll("&amp;", "&")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">");
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    });
  const sitemapLocations = locations(sitemapIndex);
  const wordSitemapLocations = new Set<string>();
  let sitemapUrlCount = 0;
  for (const location of sitemapLocations) {
    const path = new URL(location).pathname;
    const response = await get(path);
    const body = await response.text();
    if (response.status !== 200) throw new Error(`Sitemap URL did not resolve: ${path}`);
    const urls = locations(body);
    if (urls.length > 50_000 || Buffer.byteLength(body) > 50 * 1024 * 1024)
      throw new Error(`Sitemap exceeds protocol limits: ${path}`);
    sitemapUrlCount += urls.length;
    if (path.includes("sitemap-words/"))
      for (const url of urls) wordSitemapLocations.add(new URL(url).pathname);
  }
  const excludedWordSlugs = new Set([
    ...wordTiers.redirects.keys(),
    ...wordTiers.noindex,
    ...wordTiers.unlisted,
  ]);
  const expectedWordLocations = new Set(
    data.entries
      .filter((entry) => !excludedWordSlugs.has(entry.slug))
      .map((entry) => `${base}/kata/${entry.slug}/`),
  );
  // Duplikat bersufiks angka ("ppk-skpd-2") sengaja dikeluarkan dari sitemap;
  // entri dasarnya ("ppk-skpd") wajib tetap ada.
  const omittedWordLocations = [...expectedWordLocations].filter(
    (url) => !wordSitemapLocations.has(url),
  );
  if (
    [...wordSitemapLocations].some((url) => !expectedWordLocations.has(url)) ||
    omittedWordLocations.some((url) => {
      const base = /^(.+)-\d+\/$/u.exec(url)?.[1];
      return !base || !wordSitemapLocations.has(`${base}/`);
    })
  )
    throw new Error("Word sitemap coverage does not match the SQLite word set");

  const redirectSample = wordTiers.redirects.entries().next().value as [string, string] | undefined;
  if (!redirectSample) throw new Error("Expected reference-only word redirects");
  const [redirectSlug, redirectTarget] = redirectSample;
  const redirectResponse = await get(`/kata/${redirectSlug}/`);
  if (
    ![301, 308].includes(redirectResponse.status) ||
    !redirectResponse.headers.get("location")?.endsWith(`/kata/${redirectTarget}/`)
  )
    throw new Error("Reference-only variant did not redirect to its canonical headword");
  const noindexSample = [...wordTiers.noindex][0];
  if (!noindexSample) throw new Error("Expected unresolved reference-only word entries");
  const noindexPage = await get(`/kata/${noindexSample}/`);
  if (
    noindexPage.status !== 200 ||
    !/<meta name="robots" content="noindex, follow"/u.test(await noindexPage.text())
  )
    throw new Error("Unresolved reference-only word page is not noindex,follow");
  const unlistedSample = [...wordTiers.unlisted][0];
  if (!unlistedSample) throw new Error("Expected thin word entries outside the sitemap tier");
  const unlistedPage = await get(`/kata/${unlistedSample}/`);
  if (unlistedPage.status !== 200) throw new Error("Thin word page stopped resolving");
  console.log(
    `SSR_METRICS ${JSON.stringify({
      wordRoutes: data.stats.uniqueHeadwords,
      homeHtmlBytes: Buffer.byteLength(homeHtml),
      dailyWordSlug,
      representativeWordHtmlBytes: Buffer.byteLength(wordHtml),
      representativeWordJavaScriptModules: (wordHtml.match(/<script[^>]+type="module"/gu) || [])
        .length,
      sitemapCount: sitemapLocations.length,
      sitemapUrlCount,
    })}`,
  );
} finally {
  child.kill();
  await child.exited;
}
