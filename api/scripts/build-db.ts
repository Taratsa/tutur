import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Database } from "bun:sqlite";
import type { PreparedData } from "@tutur/shared/types";
import { buildDatabase, insertWordGraphs } from "../src/database.ts";

interface WordGraphFile {
  graphs?: Record<string, unknown>;
  corpusSentences?: number;
}

const dataPath = new URL("../../build/data/site.json", import.meta.url);
const graphPath = new URL("../../build/data/word_graph.json", import.meta.url);
const outputDirectory = new URL("../data/", import.meta.url);
const outputPath = fileURLToPath(new URL("search.sqlite", outputDirectory));
const temporaryPath = fileURLToPath(new URL("search.sqlite.next", outputDirectory));

const baseOnly = process.argv.includes("--base-only");
const data = (await Bun.file(dataPath).json()) as PreparedData;
let graphData: WordGraphFile | null = null;
if (!baseOnly) {
  try {
    graphData = (await Bun.file(graphPath).json()) as WordGraphFile;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}
await mkdir(outputDirectory, { recursive: true });
await rm(temporaryPath, { force: true });
try {
  const result = buildDatabase(data, temporaryPath);
  let graphCount = 0;
  if (graphData?.graphs) {
    const graphDb = new Database(temporaryPath);
    graphCount = insertWordGraphs(graphDb, graphData.graphs);
    graphDb
      .prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)")
      .run("graphCorpusSentences", String(graphData.corpusSentences ?? 0));
    graphDb.close();
  }
  await rename(temporaryPath, outputPath);
  console.log(
    `DB_METRICS ${JSON.stringify({ ...data.stats, graphWords: graphCount, bytes: Bun.file(outputPath).size })}`,
  );
} catch (error) {
  await rm(temporaryPath, { force: true });
  throw error;
}
