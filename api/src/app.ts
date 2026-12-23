import { cors } from "hono/cors";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import type { Context } from "hono";
import type { Database } from "bun:sqlite";
import * as z from "zod";
import { createMcp, MCP_TOOLS } from "./mcp.ts";
import { createSearcher, SearchInputError, validateSearchParams } from "./search.ts";
import type { SearchParams } from "./search.ts";

const SEARCH_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";
// Umami membuang event ber-User-Agent bot (termasuk curl dan pustaka HTTP), jadi
// pengiriman server-ke-server memakai UA tetap yang lolos filter tersebut.
const UMAMI_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) TuturAPI/1.0";
const TOOL_CALL = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string() }),
});

type JsonErrorStatus = 400 | 404 | 413 | 429 | 500;
type AppEnv = Record<string, string | undefined>;

function allowedOrigins(value: string | undefined): Set<string> {
  return new Set(
    String(value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

function clientKey(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim();
    const cfIp = c.req.header("cf-connecting-ip");
    if (cfIp) return cfIp;
  }
  return "local";
}

function readCount(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) ? fallback : Math.max(0, parsed);
}

function jsonError(c: Context, status: JsonErrorStatus, error: string, headers = {}) {
  return c.json({ error }, status, headers);
}

interface CacheEntry {
  payload: string;
  etag: string;
  storedAt: number;
}

export function createApp({
  db,
  env = process.env,
  now = () => Date.now(),
}: {
  db: Database;
  env?: AppEnv;
  now?: () => number;
}) {
  if (!db) throw new Error("A read-only SQLite database is required");
  const app = new Hono();
  const { searchPrepared } = createSearcher(db);
  const origins = allowedOrigins(env.CORS_ORIGIN);
  // API bersifat publik: tanpa CORS_ORIGIN (atau CORS_ORIGIN=*) semua origin
  // diizinkan mengakses endpoint baca-saja ini.
  const publicAccess = origins.has("*") || origins.size === 0;
  const trustProxy = env.TRUST_PROXY === "1";
  const windowMs = 60_000;
  const rateLimit = Math.max(1, Number.parseInt(env.RATE_LIMIT_PER_MINUTE ?? "120", 10) || 120);
  const clientEvictionThreshold = Math.max(rateLimit * 4, 4096);
  const clients = new Map<string, { startedAt: number; count: number }>();

  // Cache respons dalam proses: hanya 200, dibatasi SEARCH_CACHE_MAX entri
  // (LRU), kedaluwarsa setelah SEARCH_CACHE_TTL milidetik, dan bisa dimatikan
  // dengan SEARCH_CACHE_TTL=0.
  const cacheTtl = readCount(env.SEARCH_CACHE_TTL, 60_000);
  const cacheMax = readCount(env.SEARCH_CACHE_MAX, 2048);
  const cache = new Map<string, CacheEntry>();

  function lookupCache(key: string, timestamp: number): CacheEntry | null {
    if (cacheTtl <= 0 || cacheMax <= 0) return null;
    const hit = cache.get(key);
    if (!hit) return null;
    if (timestamp - hit.storedAt >= cacheTtl) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }

  function storeCache(key: string, entry: Omit<CacheEntry, "storedAt">, timestamp: number): void {
    if (cacheTtl <= 0 || cacheMax <= 0) return;
    cache.set(key, { ...entry, storedAt: timestamp });
    if (cache.size > cacheMax) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  app.use("*", compress());
  app.use(
    "*",
    cors({ origin: publicAccess ? "*" : (origin) => (origins.has(origin) ? origin : "") }),
  );

  // Analitik pemakaian API: aktif hanya bila kedua variabel diisi. Teks pencarian
  // tidak pernah dikirim, dan respons tidak menunggu Umami.
  const { UMAMI_URL: umamiUrl, UMAMI_WEBSITE_ID: umamiWebsiteId } = env;
  const umamiEndpoint = umamiUrl && umamiWebsiteId ? new URL("/api/send", umamiUrl).href : null;

  function track(c: Context, name: string, data: Record<string, string | number>): void {
    if (!umamiEndpoint) return;
    const client = clientKey(c, trustProxy);
    const url = new URL(c.req.url);
    void fetch(umamiEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UMAMI_USER_AGENT },
      body: JSON.stringify({
        type: "event",
        payload: {
          website: umamiWebsiteId,
          hostname: url.hostname,
          url: url.pathname,
          name,
          // Tanpa proxy tepercaya IP klien tidak diketahui.
          ip: client === "local" ? undefined : client,
          data: { ...data, source: c.req.header("sec-fetch-site") ? "browser" : "client" },
        },
      }),
      signal: AbortSignal.timeout(3000),
    }).catch((error) => console.warn("Umami tracking failed:", error.message));
  }

  app.use("/api/search", async (c, next) => {
    await next();
    // Nilai tak valid (400) tidak diteruskan apa adanya.
    const type = c.res.status === 400 ? "invalid" : (c.req.query("type") ?? "all");
    track(c, "api-search", { type, status: c.res.status });
  });

  // Satu kuota per klien untuk /api/search dan /api/mcp.
  function rateLimited(c: Context, timestamp: number) {
    const client = clientKey(c, trustProxy);
    const window = clients.get(client);
    if (!window || timestamp - window.startedAt >= windowMs) {
      // Jendela yang sudah lewat tidak pernah bisa aktif lagi, jadi sebelum
      // peta tumbuh tanpa batas, buang entri yang kedaluwarsa.
      if (clients.size >= clientEvictionThreshold) {
        for (const [key, entry] of clients) {
          if (timestamp - entry.startedAt >= windowMs) clients.delete(key);
        }
      }
      clients.set(client, { startedAt: timestamp, count: 1 });
    } else if (window.count >= rateLimit) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (timestamp - window.startedAt)) / 1000));
      return jsonError(c, 429, "Terlalu banyak permintaan. Coba lagi sebentar.", {
        "Retry-After": String(retryAfter),
      });
    } else {
      window.count += 1;
    }
    return null;
  }

  const mcp = createMcp({
    db,
    searchPrepared,
    siteUrl: env.SITE_URL || "https://tutur.taratsa.id",
  });
  app.all(
    "/api/mcp",
    bodyLimit({
      maxSize: 64 * 1024,
      onError: (c) => jsonError(c, 413, "Request body is too large"),
    }),
    async (c) => {
      const limited = rateLimited(c, now());
      if (limited) return limited;
      let parsedBody: unknown;
      if (c.req.method === "POST") {
        try {
          parsedBody = await c.req.json();
        } catch {
          return jsonError(c, 400, "Invalid JSON");
        }
        // Batch akan meloloskan banyak panggilan dengan satu jatah rate limit.
        if (Array.isArray(parsedBody)) return jsonError(c, 400, "Batch requests are not supported");
      }
      const response = await mcp.fetch(c.req.raw, { parsedBody });
      const call = TOOL_CALL.safeParse(parsedBody);
      if (call.success) {
        const { name } = call.data.params;
        const tool = MCP_TOOLS.includes(name) ? name : "unknown";
        track(c, "mcp-tool", { tool, status: response.status });
      }
      return response;
    },
  );

  app.get("/health", (c) => c.json({ status: "ok" }, 200, { "Cache-Control": "no-store" }));
  app.get("/api/search", (c: Context) => {
    let query: SearchParams;
    try {
      query = validateSearchParams(c.req.query());
    } catch (error) {
      if (error instanceof SearchInputError) return jsonError(c, 400, error.message);
      throw error;
    }
    const timestamp = now();
    const limited = rateLimited(c, timestamp);
    if (limited) return limited;

    const cacheKey = `${query.query}\u0000${query.type}\u0000${query.limit}`;
    const cacheHit = lookupCache(cacheKey, timestamp);
    if (cacheHit) {
      if (c.req.header("if-none-match") === cacheHit.etag) {
        return c.body(null, 304, {
          ETag: cacheHit.etag,
          "Cache-Control": SEARCH_CACHE_CONTROL,
        });
      }
      return c.body(cacheHit.payload, 200, {
        "Content-Type": "application/json; charset=UTF-8",
        ETag: cacheHit.etag,
        "Cache-Control": SEARCH_CACHE_CONTROL,
      });
    }

    let payload: string;
    let etag: string;
    try {
      const results = searchPrepared(query);
      payload = JSON.stringify({ query: query.query, results });
      etag = `W/"${Bun.hash(payload).toString(36)}"`;
    } catch (error) {
      if (error instanceof SearchInputError) return jsonError(c, 400, error.message);
      console.error(error);
      return jsonError(c, 500, "Pencarian sedang tidak tersedia.");
    }
    storeCache(cacheKey, { payload, etag }, timestamp);

    if (c.req.header("if-none-match") === etag) {
      return c.body(null, 304, { ETag: etag, "Cache-Control": SEARCH_CACHE_CONTROL });
    }
    return c.body(payload, 200, {
      "Content-Type": "application/json; charset=UTF-8",
      ETag: etag,
      "Cache-Control": SEARCH_CACHE_CONTROL,
    });
  });

  app.notFound((c) => jsonError(c, 404, "Not found"));
  app.onError((error, c) => {
    console.error(error);
    return jsonError(c, 500, "Pencarian sedang tidak tersedia.");
  });
  return app;
}
