# Tag mengambang 1.x mengikuti rilis Bun terbaru (pola resmi oven/bun:1)
FROM oven/bun:1-alpine AS base

# --- Tahap build: database SQLite + bundle SSR Astro ------------------------
FROM base AS build
WORKDIR /app

# Manifest workspace lebih dulu: instalasi dependensi ter-cache sampai lockfile
# berubah. Linker hoisted menjaga layout node_modules klasik agar chunk SSR Astro
# tetap bisa menyelesaikan impor dependensi yang dieksternalisasi.
COPY package.json bun.lock ./
COPY shared/package.json shared/package.json
COPY api/package.json api/package.json
COPY ui/package.json ui/package.json
RUN bun install --frozen-lockfile --linker hoisted

# Dataset sumber lebih dulu: layer besar ini stabil dan tetap ter-cache saat
# kode UI/API berubah. Jangan taruh COPY source di atasnya.
COPY data/edisi-IV/dictionary__JSON.json data/edisi-IV/dictionary__JSON.json
COPY data/baku-nonbaku/dictionary_baku_nonbaku__JSON.json data/baku-nonbaku/dictionary_baku_nonbaku__JSON.json
COPY data/sinonim/dictionary_sinonim__JSON.json data/sinonim/dictionary_sinonim__JSON.json
COPY data/antonim/dictionary_antonim__JSON.json data/antonim/dictionary_antonim__JSON.json
COPY data/indolex/indolex__JSON.json data/indolex/indolex__JSON.json
COPY data/indolex/indolex_root_frequencies__JSON.json data/indolex/indolex_root_frequencies__JSON.json
COPY data/indolex/kbbi_edisi_iv_enrichment__JSON.json data/indolex/kbbi_edisi_iv_enrichment__JSON.json
COPY data/kamus-alay/dictionary_kamus_alay__JSON.json data/kamus-alay/dictionary_kamus_alay__JSON.json
COPY data/kbbi-v6/kbbi_v6__JSON.json data/kbbi-v6/kbbi_v6__JSON.json
COPY data/etymology-db/etymology_db_indonesian__JSON.json data/etymology-db/etymology_db_indonesian__JSON.json
COPY data/kaikki/kaikki.org-dictionary-Indonesian.jsonl.gz data/kaikki/kaikki.org-dictionary-Indonesian.jsonl.gz
COPY data/leipzig data/leipzig

# Pipeline data hanya bergantung pada shared/src + skrip persiapan. Layer ini
# tetap ter-cache saat source api/ui berubah.
COPY shared/src shared/src
COPY scripts/prepare-data.ts scripts/prepare-word-graph.ts scripts/leipzig-corpora.ts scripts/
RUN bun run data:prepare && bun scripts/prepare-word-graph.ts

# Database builder hanya bergantung pada api; perubahan UI tidak memicu rebuild SQLite.
COPY api/scripts api/scripts
COPY api/src api/src
RUN bun run --cwd api db:build

# Font Gill Sans tidak ada di git; diunduh sekali dan ter-cache di layer ini.
COPY scripts/fetch-fonts.ts scripts/
RUN bun scripts/fetch-fonts.ts

# Source UI paling sering berubah; taruh paling akhir agar layer data dan SQLite
# tetap ter-cache.
COPY ui ui

# Bundle SSR Astro menyematkan SITE_URL dan URL API ke aset client saat build
ARG SITE_URL=http://localhost:4321
ARG BASE_PATH=/
ARG PUBLIC_SEARCH_API_URL=http://localhost:3001
ARG PUBLIC_TWITTER_SITE=@taratsa
ARG PUBLIC_FORMBRICKS_APP_URL=https://feedback.taratsa.id
ARG PUBLIC_FORMBRICKS_WORKSPACE_ID=cmuxi018b000101pfmpnjlaav
ARG PUBLIC_FORMBRICKS_SURVEY_ID=cmuxi5x3a000901pfb2nb0j0b
ENV SITE_URL=$SITE_URL \
    BASE_PATH=$BASE_PATH \
    PUBLIC_SEARCH_API_URL=$PUBLIC_SEARCH_API_URL \
    PUBLIC_TWITTER_SITE=$PUBLIC_TWITTER_SITE \
    PUBLIC_FORMBRICKS_APP_URL=$PUBLIC_FORMBRICKS_APP_URL \
    PUBLIC_FORMBRICKS_WORKSPACE_ID=$PUBLIC_FORMBRICKS_WORKSPACE_ID \
    PUBLIC_FORMBRICKS_SURVEY_ID=$PUBLIC_FORMBRICKS_SURVEY_ID \
    UI_DATABASE_PATH=../api/data/search.sqlite
RUN bun run --cwd ui astro:build

# Astro mengeksternalisasi sebagian dependensinya ke chunk SSR (impor statis dan
# dinamis). Pindai bundle untuk menemukan semua specifier tanpa jalur relatif,
# lalu kumpulkan salinan nyata (bukan symlink toko paket) agar runtime tidak
# bergantung pada layout instalasi Bun. Paket yang tidak terpasang dilewati.
# Salinan @tutur/shared dipasang langsung sebagai paket API.
RUN <<'EOF'
set -e
bun -e '
const { existsSync, readdirSync, readFileSync, mkdirSync, cpSync } = require("node:fs");
const root = "/app/ui/dist/server";
const specs = new Set();
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = dir + "/" + entry.name;
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith(".mjs")) {
      const source = readFileSync(path, "utf8");
      for (const match of source.matchAll(/(?:from\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["\x27]([^"\x27\n]+)["\x27]/g)) specs.add(match[1]);
    }
  }
};
walk(root);
const bare = [...specs].filter(
  (spec) => !spec.startsWith(".") && !spec.startsWith("/") && !spec.startsWith("#") && !spec.startsWith("node:") && !spec.startsWith("bun:") && !spec.includes("${"),
);
const packages = new Set(
  bare.map((spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0])),
);
mkdirSync("/app/runtime-ui/node_modules", { recursive: true });
mkdirSync("/app/runtime-api/node_modules/@tutur", { recursive: true });
// Pacet yang dilingkup (nested) di node_modules milik pacet lain tidak terlihat
// oleh resolusi dari /app/ui; cari langsung di pohon node_modules sebagai cadangan.
function findPkgDir(pkg) {
  const stack = ["/app/node_modules"];
  while (stack.length) {
    const dir = stack.pop();
    const candidate = dir + "/" + pkg;
    if (existsSync(candidate + "/package.json")) return candidate;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === ".bin") continue;
      const nested = dir + "/" + entry.name + "/node_modules";
      if (existsSync(nested)) stack.push(nested);
    }
  }
  return null;
}

function resolvePkgDir(pkg, paths) {
  try {
    const resolved = require.resolve(pkg, { paths });
    const marker = "/node_modules/" + pkg + "/";
    const markerIndex = resolved.lastIndexOf(marker);
    if (markerIndex >= 0) return resolved.slice(0, markerIndex + marker.length - 1);
  } catch {
  }
  return findPkgDir(pkg);
}

const queue = [...packages].map((pkg) => ({ pkg, paths: ["/app/ui"] }));
const queued = new Set(packages);
const copied = new Set();
while (queue.length) {
  const { pkg, paths } = queue.shift();
  if (copied.has(pkg)) continue;
  const sourceDir = resolvePkgDir(pkg, paths);
  copied.add(pkg);
  if (!sourceDir) {
    console.log("SKIP (tidak terpasang):", pkg);
    continue;
  }
  const destination = "/app/runtime-ui/node_modules/" + pkg;
  mkdirSync(destination.slice(0, destination.lastIndexOf("/")), { recursive: true });
  cpSync(sourceDir, destination, { recursive: true, dereference: true });
  console.log("COPY", pkg, "dari", sourceDir);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(sourceDir + "/package.json", "utf8"));
  } catch {
    manifest = {};
  }
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    for (const dependency of Object.keys(manifest[field] ?? {})) {
      if (queued.has(dependency)) continue;
      queued.add(dependency);
      queue.push({ pkg: dependency, paths: [sourceDir] });
    }
  }
}
// Dependensi runtime API beserta turunannya.
const apiManifest = JSON.parse(readFileSync("/app/api/package.json", "utf8"));
const apiQueue = Object.keys(apiManifest.dependencies)
  .filter((pkg) => pkg !== "@tutur/shared")
  .map((pkg) => ({ pkg, paths: ["/app/api"] }));
const apiQueued = new Set(apiQueue.map((item) => item.pkg));
while (apiQueue.length) {
  const { pkg, paths } = apiQueue.shift();
  const sourceDir = resolvePkgDir(pkg, paths);
  if (!sourceDir) throw new Error(pkg + " tidak ditemukan untuk runtime API");
  cpSync(sourceDir, "/app/runtime-api/node_modules/" + pkg, { recursive: true, dereference: true });
  const manifest = JSON.parse(readFileSync(sourceDir + "/package.json", "utf8"));
  for (const dependency of Object.keys(manifest.dependencies ?? {})) {
    if (apiQueued.has(dependency)) continue;
    apiQueued.add(dependency);
    apiQueue.push({ pkg: dependency, paths: [sourceDir] });
  }
}
cpSync("/app/shared", "/app/runtime-api/node_modules/@tutur/shared", { recursive: true, dereference: true });
'
EOF

# --- Tahap runtime -----------------------------------------------------------
FROM base
WORKDIR /app

# sharp/librsvg needs an installed font to render SVG text in generated OG images.
RUN apk add --no-cache fontconfig ttf-dejavu

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4321 \
    UI_DATABASE_PATH=/app/api/data/search.sqlite \
    SEARCH_DB_PATH=/app/api/data/search.sqlite

# Bundle SSR UI + paket-paket yang dieksternalisasi Astro
COPY --from=build /app/ui/dist ui/dist
COPY --from=build /app/runtime-ui/node_modules ui/node_modules

# API pencarian + MCP: sumber, dependensi, dan @tutur/shared (salinan nyata, tanpa symlink)
COPY --from=build /app/api/src api/src
COPY --from=build /app/runtime-api/node_modules api/node_modules

# Database hanya dibuka read-only
COPY --from=build /app/api/data/search.sqlite api/data/search.sqlite

USER bun
EXPOSE 4321 3001

# Server SSR UI di 4321 secara default; jalankan API pencarian dengan:
#   docker run -e PORT=3001 -p 3001:3001 tutur bun api/src/index.ts
CMD ["bun", "ui/dist/server/entry.mjs"]
