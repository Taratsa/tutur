import { absoluteRoute } from "./site.ts";
import { letterPath, pageCount } from "./alphabet.ts";
import { splitSitemapUrls } from "@tutur/shared/sitemap";

interface SitemapLetterData {
  letters: Record<string, string[]>;
}

interface SitemapEntryData {
  entries: { slug: string }[];
}

function xmlEscape(value: string): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function renderUrlset(paths: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>${xmlEscape(absoluteRoute(path))}</loc></url>`).join("")}</urlset>`;
}

export function renderSitemapIndex(paths: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<sitemap><loc>${xmlEscape(absoluteRoute(path))}</loc></sitemap>`).join("")}</sitemapindex>`;
}

export function alphabetPaths(data: SitemapLetterData): string[] {
  return Object.entries(data.letters).flatMap(([letter, slugs]) =>
    Array.from({ length: pageCount(slugs) }, (_, index) => letterPath(letter, index + 1)),
  );
}

export function wordSitemapParts(data: SitemapEntryData): string[][] {
  return splitSitemapUrls(data.entries.map((entry) => `/kata/${entry.slug}/`));
}

export { xmlEscape };
