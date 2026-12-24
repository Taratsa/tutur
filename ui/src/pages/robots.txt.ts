import { absoluteRoute, sitePath } from "../lib/site.ts";

export const prerender = true;

export function GET() {
  return new Response(
    `User-agent: *\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\nAllow: /\nDisallow: ${sitePath("/search/")}\nSitemap: ${absoluteRoute("/sitemap-index.xml")}\n`,
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    },
  );
}
