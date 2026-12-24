export const WORDS_PER_PAGE = 250;
export const LETTER_ORDER = [
  "0-9",
  ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(97 + index)),
  "lainnya",
];

export function pageCount(words: readonly unknown[]): number {
  return Math.max(1, Math.ceil(words.length / WORDS_PER_PAGE));
}

export function pageWords<T>(words: readonly T[], page: number): T[] {
  const start = (page - 1) * WORDS_PER_PAGE;
  return words.slice(start, start + WORDS_PER_PAGE);
}

export function letterPath(letter: string, page = 1): string {
  return page === 1 ? `/huruf/${letter}/` : `/huruf/${letter}/${page}/`;
}
