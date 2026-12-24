/**
 * Returns the letters of a word in a different order when possible.
 * The original word is returned for single-letter or single-letter-kind words.
 */
export function scrambleWord(word: string, random: () => number = Math.random): string {
  const letters = [...word];
  if (letters.length < 2 || new Set(letters).size < 2) return word;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const shuffled = [...letters];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    const candidate = shuffled.join("");
    if (candidate !== word) return candidate;
  }

  return letters.slice(1).join("") + letters[0];
}
