import { getAlphabetPaths } from "../lib/server-data.ts";
import { renderUrlset } from "../lib/sitemap.ts";

export const prerender = false;

export function GET() {
  return new Response(renderUrlset(getAlphabetPaths()), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
