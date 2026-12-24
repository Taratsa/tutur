export const RHYME_KIND_LABELS: Record<string, string> = {
  akhir: "rima akhir",
  awal: "rima awal",
};

export function rhymeKindLabel(kind: string): string {
  return RHYME_KIND_LABELS[kind] ?? kind;
}

export function rhymeDisplay(key: string, kind: string): string {
  return kind === "awal" ? `${key}-` : `-${key}`;
}

export function rhymePath(kind: string, key: string, page = 1): string {
  return page === 1 ? `/rima/${kind}/${key}/` : `/rima/${kind}/${key}/${page}/`;
}
