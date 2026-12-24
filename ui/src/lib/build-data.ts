import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { PreparedData } from "@tutur/shared/types";

let dataPromise: Promise<PreparedData> | undefined;

export function loadSiteData(): Promise<PreparedData> {
  dataPromise ??= readFile(resolve(process.cwd(), "../build/data/site.json"), "utf8").then(
    (text) => JSON.parse(text) as PreparedData,
  );
  return dataPromise;
}
