function combinations<T>(items: readonly T[], count: number): T[][] {
  if (count === 0) return [[]];
  const result: T[][] = [];
  for (let index = 0; index <= items.length - count; index += 1) {
    for (const rest of combinations(items.slice(index + 1), count - 1)) {
      result.push([items[index], ...rest]);
    }
  }
  return result;
}

function renderSplit(word: string, boundaries: readonly number[]): string {
  let split = "";
  let previous = 0;
  for (const boundary of boundaries) {
    split += `${word.slice(previous, boundary)}·`;
    previous = boundary;
  }
  return split + word.slice(previous);
}

/**
 * Builds four syllable-split options for a word: the correct split and three
 * near misses that keep the same number of syllables.
 */
export function syllableOptions(word: string, correct: string): string[] {
  if (!/^[a-z]+$/u.test(word)) throw new Error(`Invalid syllable word: ${word}`);
  const parts = correct.split("·");
  if (parts.length < 2 || parts.join("") !== word)
    throw new Error(`Invalid syllable split for ${word}: ${correct}`);

  const boundaries: number[] = [];
  let offset = 0;
  for (const part of parts.slice(0, -1)) {
    offset += part.length;
    boundaries.push(offset);
  }
  const positions = Array.from({ length: word.length - 1 }, (_, index) => index + 1);
  const candidates = combinations(positions, boundaries.length).map((candidate) => ({
    split: renderSplit(word, candidate),
    distance: candidate.reduce(
      (total, boundary, index) => total + Math.abs(boundary - boundaries[index]),
      0,
    ),
  }));
  const distractors = candidates
    .filter((candidate) => candidate.split !== correct)
    .sort((left, right) => left.distance - right.distance || left.split.localeCompare(right.split));
  if (distractors.length < 3) throw new Error(`Not enough syllable splits for ${word}: ${correct}`);
  return [correct, ...distractors.slice(0, 3).map((candidate) => candidate.split)];
}
