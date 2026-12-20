import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { graph } from "../src/server.js";
import type { ReviewState } from "../src/types.js";

const diff = await readFile("pr.diff", "utf8");
const initial: ReviewState = {
  runId: randomUUID(),
  pullRequest: { owner: "fastify", repo: "fastify", number: 7391, diff },
  selectedReviewers: ["security", "bugs", "tests"], outcomes: {}, criticFeedback: "", criticRetry: 0,
  approval: "pending", status: "reviewing", traces: [],
};
const started = Date.now();
const result = await graph.invoke(initial) as ReviewState;
const elapsedMs = Date.now() - started;
const artifact = {
  pullRequest: "https://github.com/fastify/fastify/pull/7391",
  model: process.env.MODEL,
  elapsedMs,
  status: result.review && !result.error ? "awaiting_approval" : "failed",
  error: result.error,
  approval: result.approval,
  review: result.review,
  traces: result.traces,
  estimatedCostUsd: result.traces.reduce((sum, trace) => sum + trace.costUsd, 0),
  guardReservationsUsd: result.traces.reduce((sum, trace) => sum + trace.guardReservationUsd, 0),
};
await mkdir("work", { recursive: true });
await writeFile("work/real-pr-7391-run.json", JSON.stringify(artifact, null, 2));
console.log(JSON.stringify({ ...artifact, traces: result.traces.map(({ agent, status, latencyMs, inputTokens, outputTokens, costUsd, guardReservationUsd, attempt, error }) => ({ agent, status, latencyMs, inputTokens, outputTokens, costUsd, guardReservationUsd, attempt, error })) }, null, 2));
if (!result.review || result.error) process.exitCode = 1;
