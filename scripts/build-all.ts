import { performance } from "node:perf_hooks";

const started = performance.now();
const root = new URL("../", import.meta.url).pathname;

type Stage = [label: string, command: string, args: string[]];

async function run(label: string, command: string, args: string[]): Promise<void> {
  const stageStarted = performance.now();
  const child = Bun.spawn([command, ...args], {
    cwd: root,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await child.exited;
  const elapsed = Math.round(performance.now() - stageStarted);
  console.log(`STAGE_MS ${label} ${elapsed}ms (${(elapsed / 1000).toFixed(1)}s)`);
  if (exitCode !== 0) throw new Error(`${label} exited with code ${exitCode}`);
}

async function runTogether(stages: Stage[]): Promise<void> {
  const results = await Promise.allSettled(
    stages.map(([label, command, args]) => run(label, command, args)),
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

async function main() {
  await run("clean", "bun", ["run", "clean"]);
  await run("data:prepare", "bun", ["run", "data:prepare"]);
  await run("fetch-fonts", "bun", ["scripts/fetch-fonts.ts"]);

  // Setelah site.json siap, graf kata, database dasar, dan bundle UI independen.
  await runTogether([
    ["prepare-word-graph", "bun", ["scripts/prepare-word-graph.ts"]],
    ["db:build:base", "bun", ["api/scripts/build-db.ts", "--base-only"]],
    ["astro:build", "bun", ["run", "--cwd", "ui", "astro:build"]],
  ]);
  await run("db:insert-word-graph", "bun", ["api/scripts/insert-word-graph.ts"]);

  // Ketiga validator hanya membaca artefak dan memakai port sendiri-sendiri.
  await runTogether([
    ["validate", "bun", ["run", "validate"]],
    ["validate:ssr", "bun", ["run", "validate:ssr"]],
    ["validate:a11y", "bun", ["run", "validate:a11y"]],
  ]);
  console.log(`BUILD_DURATION_MS ${Math.round(performance.now() - started)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
