import { expect, test } from "bun:test";
import { createSearchClient, type SearchResult } from "../src/lib/search-client.ts";

interface PendingRequest {
  query: string | null;
  resolve: (value: Response | PromiseLike<Response>) => void;
  reject: (reason?: unknown) => void;
  signal: AbortSignal;
}

test("a newer search cancels and wins over an obsolete request", async () => {
  const pending: PendingRequest[] = [];
  const client = createSearchClient({
    endpoint: "http://localhost:3001/api/search",
    fetchImpl: (url, options) =>
      new Promise<Response>((resolve, reject) => {
        pending.push({
          query: new URL(url).searchParams.get("q"),
          resolve,
          reject,
          signal: options.signal,
        });
        options.signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
        );
      }),
  });

  const newResult: SearchResult = { type: "dictionary", word: "bah", summary: "baru" };
  const oldResult: SearchResult = { type: "dictionary", word: "ba", summary: "lama" };
  const first = client.search("ba", "all");
  const second = client.search("bah", "all");
  pending[1].resolve(new Response(JSON.stringify({ results: [newResult] }), { status: 200 }));
  pending[0].resolve(new Response(JSON.stringify({ results: [oldResult] }), { status: 200 }));
  expect(await first).toBeNull();
  expect(await second).toEqual({ results: [newResult] });
  expect(pending[0].signal.aborted).toBe(true);
});
