import { absoluteRoute, SITE_URL } from "../lib/site.ts";

export const prerender = true;

const link = (path: string, title: string, note: string) =>
  `- [${title}](${absoluteRoute(path)}): ${note}`;

export function GET() {
  const search = new URL(
    import.meta.env.PUBLIC_SEARCH_API_URL || "http://localhost:3001/api/search",
    SITE_URL,
  );
  const mcp = new URL("mcp", search);
  const body = `# Tutur

> Kamus Bahasa Indonesia daring: arti kata (KBBI), kata baku, sinonim, antonim, bentuk slang, etimologi, rima, dan panduan ejaan. Konten berbahasa Indonesia.

## Cari

${link("/search/", "Pencarian global", "Cari lintas koleksi dengan parameter `?q=` dan `?type=` (all, dictionary, baku, sinonim, antonim, slang, rima, rima-awal).")}
${link("/kata/benar/", "Halaman kata", "Setiap entri berada di `/kata/<slug>/`: definisi, relasi kata, etimologi, contoh kalimat, dan rima.")}
${link("/huruf/a/", "Indeks huruf", "Daftar kata per huruf awal di `/huruf/<huruf>/`.")}
${link("/populer/", "Kata populer", "Kata yang paling sering dipakai.")}
${link("/rima/", "Rima", "Kelompok kata berima akhir dan awal.")}

## API dan MCP

Akses mesin gratis tanpa kunci, maksimal 120 permintaan per menit per IP.

- REST: \`GET ${search}?q=<kata>&type=all&limit=20\` (JSON).
- MCP (Streamable HTTP, tanpa sesi): \`${mcp}\`
- Tool MCP \`search\`: argumen \`query\`, \`type\` (all, dictionary, baku, sinonim, antonim, slang, rima, rima-awal), \`limit\` (1-50).
- Tool MCP \`get_word\`: argumen \`word\`; definisi KBBI, suku kata, pelafalan, sinonim, antonim, bentuk slang, etimologi, dan contoh.

## Rujukan

${link("/ejaan/kata-pengantar/", "Panduan ejaan", "Ringkasan Pedoman Umum Ejaan Bahasa Indonesia: huruf, kata, tanda baca, serapan.")}
${link("/dokumentasi-api/", "Dokumentasi API", "API JSON publik dan server MCP (CORS terbuka, ber-rate-limit).")}
${link("/sumber/", "Sumber data", "Asal data dan lisensi.")}
${link("/about/", "Tentang proyek", "Kepemilikan dan batasan layanan.")}

## Optional

${link("/sitemap-index.xml", "Peta situs", "Daftar seluruh URL untuk perayapan.")}
${link("/kuis/", "Kuis", "Permainan kosakata.")}
${link("/tebak-kata/", "Tebak kata", "Permainan tebak kata.")}
${link("/teka-silang/", "Teka-teki silang", "Permainan teka-teki silang.")}
${link("/suku-kata/", "Suku kata", "Latihan memenggal kata menjadi suku kata.")}
${link("/anagram/", "Anagram", "Permainan menyusun huruf acak menjadi kata.")}
`;
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
