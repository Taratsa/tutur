export type LetterState = "absent" | "present" | "correct";

export function scoreGuess(answer: string, guess: string): LetterState[] {
  const result = Array<LetterState>(answer.length).fill("absent");
  const remaining = new Map<string, number>();

  for (let index = 0; index < answer.length; index += 1) {
    if (guess[index] === answer[index]) result[index] = "correct";
    else remaining.set(answer[index], (remaining.get(answer[index]) || 0) + 1);
  }

  for (let index = 0; index < guess.length; index += 1) {
    if (result[index] === "correct") continue;
    const count = remaining.get(guess[index]) || 0;
    if (count > 0) {
      result[index] = "present";
      remaining.set(guess[index], count - 1);
    }
  }

  return result;
}
