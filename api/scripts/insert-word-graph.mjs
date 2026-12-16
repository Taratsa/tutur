import { Database } from "bun:sqlite";
import { fileURLToPath } from "node:url";
import { insertWordGraphs } from "../src/database.ts";

const graphPath = new URL("../../build/data/word_graph.json", import.meta.url);
const outputPath = fileURLToPath(new URL("../data/search.sqlite", import.meta.url));
const graphData = await Bun.file(graphPath).json();
if (!graphData?.graphs) throw new Error(`Word graph data is missing: ${graphPath.pathname}`);

const db = new Database(outputPath);
try {
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY;");
  const graphCount = insertWordGraphs(db, graphData.graphs);
  db.prepare("INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)").run(
    "graphCorpusSentences",
    String(graphData.corpusSentences ?? 0),
  );
  console.log(`GRAPH_DB_METRICS ${JSON.stringify({ graphWords: graphCount })}`);
} finally {
  db.close();
}
