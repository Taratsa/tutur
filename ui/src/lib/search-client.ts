export interface SearchResult {
  type: string;
  word: string;
  counterpart?: string;
  slug?: string;
  url?: string;
  summary: string;
}

export interface SearchResponse {
  query?: string;
  results: SearchResult[];
}

export interface SearchClientOptions {
  endpoint: string;
  fetchImpl?: (url: URL, init: { signal: AbortSignal }) => Promise<Response>;
}

export interface SearchClient {
  search(query: string, type: string, limit?: number): Promise<SearchResponse | null>;
  cancel(): void;
}

export function createSearchClient({
  endpoint,
  fetchImpl = fetch,
}: SearchClientOptions): SearchClient {
  let controller: AbortController | undefined;
  let requestId = 0;

  return {
    async search(query: string, type: string, limit = 20): Promise<SearchResponse | null> {
      controller?.abort();
      controller = new AbortController();
      const currentId = ++requestId;
      const url = new URL(endpoint);
      url.searchParams.set("q", query);
      url.searchParams.set("type", type);
      url.searchParams.set("limit", String(limit));

      try {
        const response = await fetchImpl(url, { signal: controller.signal });
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Pencarian gagal (${response.status})`);
        }
        const payload = (await response.json()) as SearchResponse;
        return currentId === requestId ? payload : null;
      } catch (error) {
        if (
          (typeof error === "object" &&
            error !== null &&
            "name" in error &&
            error.name === "AbortError") ||
          currentId !== requestId
        )
          return null;
        throw error;
      }
    },
    cancel(): void {
      requestId += 1;
      controller?.abort();
    },
  };
}
