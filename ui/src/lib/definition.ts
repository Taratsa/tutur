// Sumber KBBI IV memuat sebuah entri lebih dari sekali: rekaman identik
// (duplikat) dan versi teks polos (type 2) dari rekaman bermarkup (type 1).
// Teks polos hanya dipakai bila tidak ada versi bermarkup.
interface DefinitionLike {
  html: string;
  type: number | null;
}

export function dedupeDefinitions<T extends DefinitionLike>(definitions: readonly T[]): T[] {
  const markedUp = definitions.filter((definition) => definition.type !== 2);
  const source = markedUp.length > 0 ? markedUp : definitions;
  return [...new Map(source.map((definition) => [definition.html, definition])).values()];
}

// Nomor pengertian KBBI IV (<b>1</b>, <b>2</b>, ...) berderet dalam satu paragraf.
// Memutus baris sebelum tiap nomor membuat pengertian terbaca satu per satu.
// Nomor homograf (<b><sup>1</sup>abu</b>) dan angka di dalam kata tidak cocok.
export function splitSenses(html: string): string {
  return html
    .replace(/\s*<b>(\d+)<\/b>\s*/gu, "<br><b>$1</b> ")
    .replace(/(?:<br>){2,}/gu, "<br>")
    .replace(/^<br>/u, "");
}
