import { writeFile } from "node:fs/promises";
import { cases } from "./cases.js";

type Finding = { file?: string; title?: string; explanation?: string; [key: string]: unknown };
type Result = { summary: string; findings: Finding[]; traces?: Array<{ costUsd?: number }> };
type RunState = { status: string; review?: Result; traces?: Array<{ costUsd?: number }>; error?: string };
const baseUrl = (process.env.EVAL_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const strategies = ["single", "crew"] as const;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function review(strategy: (typeof strategies)[number], item: (typeof cases)[number]) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/api/reviews`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ owner: "eval", repo: "fixture", number: 1, diff: item.diff, strategy }),
    signal: AbortSignal.timeout(Number(process.env.EVAL_REQUEST_TIMEOUT_MS ?? 180_000)),
  });
  const state = await response.json() as RunState;
  const elapsedMs = performance.now() - started;
  if (!response.ok || !state.review) throw new Error(`${strategy}/${item.id} failed (${response.status}): ${state.error ?? JSON.stringify(state)}`);
  return { strategy, id: item.id, elapsedMs, findings: state.review.findings ?? [], costUsd: (state.traces ?? []).reduce((sum, trace) => sum + (trace.costUsd ?? 0), 0) };
}

function score(rows: Awaited<ReturnType<typeof review>>[]) {
  const planted = cases.filter((item) => item.expected);
  let truePositiveFindings = 0;
  let falsePositiveFindings = 0;
  let detectedCases = 0;
  let cleanCasesWithFinding = 0;
  for (const item of cases) {
    const row = rows.find((candidate) => candidate.id === item.id)!;
    if (!item.expected) {
      if (row.findings.length) cleanCasesWithFinding++;
      falsePositiveFindings += row.findings.length;
      continue;
    }
    const matched = row.findings.some((finding) => {
      const content = `${finding.title ?? ""} ${finding.explanation ?? ""}`.toLowerCase();
      return finding.file === item.expected!.file && item.expected!.terms.some((term) => content.includes(term.toLowerCase()));
    });
    if (matched) detectedCases++;
    const matchingFinding = row.findings.find((finding) => {
      const content = `${finding.title ?? ""} ${finding.explanation ?? ""}`.toLowerCase();
      return finding.file === item.expected!.file && item.expected!.terms.some((term) => content.includes(term.toLowerCase()));
    });
    if (matchingFinding) truePositiveFindings++;
    falsePositiveFindings += row.findings.length - (matchingFinding ? 1 : 0);
  }
  const totalFindings = rows.reduce((sum, row) => sum + row.findings.length, 0);
  return {
    recall: detectedCases / planted.length,
    detectedPlantedCases: detectedCases,
    plantedCases: planted.length,
    falsePositiveFindings,
    cleanCaseFalsePositiveRate: cleanCasesWithFinding / (cases.length - planted.length),
    precision: totalFindings ? truePositiveFindings / totalFindings : 0,
    totalFindings,
    meanCostUsd: rows.reduce((sum, row) => sum + row.costUsd, 0) / rows.length,
    totalCostUsd: rows.reduce((sum, row) => sum + row.costUsd, 0),
    meanElapsedMs: rows.reduce((sum, row) => sum + row.elapsedMs, 0) / rows.length,
    totalElapsedMs: rows.reduce((sum, row) => sum + row.elapsedMs, 0),
  };
}

const results: Record<string, Awaited<ReturnType<typeof review>>[]> = {};
for (const strategy of strategies) {
  results[strategy] = [];
  for (const item of cases) {
    const row = await review(strategy, item);
    results[strategy].push(row);
    console.log(`${strategy.padEnd(6)} ${item.id.padEnd(22)} ${(row.elapsedMs / 1000).toFixed(2)}s $${row.costUsd.toFixed(5)} ${row.findings.length} finding(s)`);
    await pause(Number(process.env.EVAL_PAUSE_MS ?? 250));
  }
}
const report = {
  generatedAt: new Date().toISOString(), baseUrl, dataset: { cases: cases.length, planted: cases.filter((item) => item.expected).length, clean: cases.filter((item) => !item.expected).length },
  metrics: Object.fromEntries(strategies.map((strategy) => [strategy, score(results[strategy])])),
  runs: results,
};
const outputPath = process.env.EVAL_OUTPUT ?? "eval-results.json";
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(`\nBenchmark report written to ${outputPath}`);
console.table(report.metrics);
