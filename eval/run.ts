import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { cases } from "./cases.js";
import type { ReviewState } from "../src/types.js";

type Finding = { file?: string; title?: string; explanation?: string; [key: string]: unknown };
type Trace = { agent?: string; status?: string; costUsd?: number; error?: string };
type Result = { summary: string; findings: Finding[]; traces?: Trace[] };
type RunState = { status: string; review?: Result; traces?: Trace[]; error?: string };
type EvalRow = { strategy: (typeof strategies)[number]; id: string; elapsedMs: number; findings: Finding[]; costUsd: number; providerCalls: number };
const baseUrl = (process.env.EVAL_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const strategies = ["single", "crew"] as const;
const model = process.env.MODEL ?? "openrouter/free";
const checkpointPath = process.env.EVAL_CHECKPOINT ?? "eval-progress.json";
const requestedCaseIds = new Set((process.env.EVAL_CASE_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean));
const evalCases = requestedCaseIds.size ? cases.filter((item) => requestedCaseIds.has(item.id)) : cases;
if (requestedCaseIds.size !== evalCases.length) throw new Error("EVAL_CASE_IDS contains an unknown or duplicate case id");
const maxProviderCalls = Number(process.env.EVAL_MAX_PROVIDER_CALLS ?? Number.POSITIVE_INFINITY);
const inProcess = process.env.EVAL_HTTP !== "1";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

process.env.REVIEW_LIBRARY_MODE = "1";
const { graph, runSingle } = await import("../src/server.js");

type Checkpoint = { model: string; datasetSize: number; completed: Record<string, EvalRow[]> };
let completed: Record<string, EvalRow[]> = { single: [], crew: [] };
try {
  const saved = JSON.parse(await readFile(checkpointPath, "utf8")) as Checkpoint;
  if (saved.model !== model || saved.datasetSize !== cases.length) {
    throw new Error(`Checkpoint uses model ${saved.model} and ${saved.datasetSize} cases. Remove ${checkpointPath} to start over with ${model}.`);
  }
  completed = saved.completed;
} catch (error) {
  if (!(error instanceof Error) || !("code" in error && error.code === "ENOENT")) throw error;
}

async function saveCheckpoint() {
  const checkpoint: Checkpoint = { model, datasetSize: cases.length, completed };
  await writeFile(checkpointPath, `${JSON.stringify(checkpoint, null, 2)}\n`, "utf8");
}

const resetCrewIds = new Set((process.env.EVAL_RESET_CREW_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean));
if (resetCrewIds.size) {
  const before = completed.crew.length;
  completed.crew = completed.crew.filter((row) => !resetCrewIds.has(row.id));
  const removed = before - completed.crew.length;
  if (removed) {
    await saveCheckpoint();
    console.log(`Reset ${removed} saved crew case(s) for rerun.`);
  }
}

class EvalRequestError extends Error {
  constructor(message: string, readonly providerCalls: number) { super(message); }
}

async function review(strategy: (typeof strategies)[number], item: (typeof cases)[number]): Promise<EvalRow> {
  const started = performance.now();
  let responseCode = 200;
  let state: RunState;
  if (inProcess) {
    const initial: ReviewState = {
      runId: randomUUID(), pullRequest: { owner: "eval", repo: "fixture", number: 1, diff: item.diff },
      selectedReviewers: ["security", "bugs", "tests"], outcomes: {}, criticFeedback: "", criticRetry: 0,
      approval: "pending", status: "reviewing", traces: [],
    };
    try {
      state = strategy === "single" ? await runSingle(initial) : await graph.invoke(initial) as ReviewState;
    } catch (error) {
      throw new EvalRequestError(`${strategy}/${item.id} graph failed: ${error instanceof Error ? error.message : "graph error"}`, strategy === "single" ? 1 : 9);
    }
  } else {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/reviews`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ owner: "eval", repo: "fixture", number: 1, diff: item.diff, strategy }),
        signal: AbortSignal.timeout(Number(process.env.EVAL_REQUEST_TIMEOUT_MS ?? 180_000)),
      });
    } catch (error) {
      throw new EvalRequestError(`${strategy}/${item.id} request failed: ${error instanceof Error ? error.message : "network error"}`, strategy === "single" ? 1 : 9);
    }
    responseCode = response.status;
    try { state = await response.json() as RunState; }
    catch { throw new EvalRequestError(`${strategy}/${item.id} returned invalid JSON (${response.status})`, strategy === "single" ? 1 : 9); }
  }
  const elapsedMs = performance.now() - started;
  const traces = state.traces ?? [];
  const failed = traces.filter((entry) => entry.status === "failed");
  const calls = traces.filter((entry) => entry.status !== "skipped").length;
  if (responseCode < 200 || responseCode >= 300 || !state.review || state.status === "failed" || state.error || failed.length) {
    const errors = failed.map((entry) => `${entry.agent ?? "agent"}: ${entry.error ?? "failed"}`).join("; ");
    throw new EvalRequestError(`${strategy}/${item.id} failed (${responseCode}): ${state.error ?? (errors || JSON.stringify(state))}`, calls || (strategy === "single" ? 1 : 9));
  }
  return { strategy, id: item.id, elapsedMs, findings: state.review.findings ?? [], costUsd: traces.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0), providerCalls: calls };
}

function score(rows: EvalRow[]) {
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

const usedCalls = { value: 0 };
const retrySetting = Number(process.env.EVAL_CASE_RETRIES ?? 1);
const maxCaseRetries = Number.isFinite(retrySetting) ? Math.max(0, Math.floor(retrySetting)) : 1;
const retryDelayMs = Math.max(0, Number(process.env.EVAL_RETRY_DELAY_MS ?? 1500));
let stoppedForBudget = false;
for (const strategy of strategies) {
  for (const item of evalCases) {
    if (completed[strategy].some((row) => row.id === item.id)) continue;
    const perAttemptMaximumCalls = strategy === "single" ? 1 : 9;
    const maximumCallsForRequest = perAttemptMaximumCalls * (maxCaseRetries + 1);
    if (usedCalls.value + maximumCallsForRequest > maxProviderCalls) {
      stoppedForBudget = true;
      break;
    }
    const caseStarted = performance.now();
    let failedAttemptCalls = 0;
    let row: EvalRow | undefined;
    for (let attempt = 0; attempt <= maxCaseRetries; attempt++) {
      try {
        row = await review(strategy, item);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Evaluation request failed";
        const spent = error instanceof EvalRequestError ? error.providerCalls : perAttemptMaximumCalls;
        failedAttemptCalls += Math.min(spent, perAttemptMaximumCalls);
        const transient = /connection error|network|econn|socket|fetch failed|timed? ?out|aborted due to timeout|\b(?:408|425|429|5\d\d)\b/i.test(message);
        if (transient && attempt < maxCaseRetries) {
          console.warn(`${strategy}/${item.id} transient failure; retrying once in ${retryDelayMs} ms.`);
          await pause(retryDelayMs);
          continue;
        }
        usedCalls.value += failedAttemptCalls;
        await saveCheckpoint();
        console.error(`${message}\nSaved completed cases to ${checkpointPath}. Re-run later to resume.`);
        process.exitCode = 2;
        stoppedForBudget = true;
        break;
      }
    }
    if (stoppedForBudget) break;
    if (!row) break;
    row = { ...row, elapsedMs: performance.now() - caseStarted, providerCalls: row.providerCalls + failedAttemptCalls };
    usedCalls.value += row.providerCalls;
    completed[strategy].push(row);
    await saveCheckpoint();
    console.log(`${strategy.padEnd(6)} ${item.id.padEnd(22)} ${(row.elapsedMs / 1000).toFixed(2)}s $${row.costUsd.toFixed(5)} ${row.findings.length} finding(s), ${row.providerCalls} call(s) including retries`);
    await pause(Number(process.env.EVAL_PAUSE_MS ?? 250));
  }
  if (stoppedForBudget) break;
}

const outputPath = process.env.EVAL_OUTPUT ?? "eval-results.json";
const totalCompleted = strategies.reduce((sum, strategy) => sum + completed[strategy].length, 0);
if (totalCompleted !== cases.length * strategies.length) {
  await saveCheckpoint();
  console.log(`\nPartial run saved to ${checkpointPath}: ${completed.single.length}/${cases.length} single and ${completed.crew.length}/${cases.length} crew cases. This is not a full benchmark.`);
  process.exit(process.exitCode ?? 0);
}

const report = {
  generatedAt: new Date().toISOString(), model, baseUrl, dataset: { cases: cases.length, planted: cases.filter((item) => item.expected).length, clean: cases.filter((item) => !item.expected).length },
  metrics: Object.fromEntries(strategies.map((strategy) => [strategy, score(completed[strategy])])),
  runs: completed,
};
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
await saveCheckpoint();
console.log(`\nBenchmark report written to ${outputPath}`);
console.table(report.metrics);
