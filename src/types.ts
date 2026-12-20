import { z } from "zod";

export const FindingCategorySchema = z.enum([
  "null_safety", "authorization", "injection", "secret_exposure", "path_traversal",
  "cookie_security", "bounds", "async_flow", "error_handling", "configuration",
  "unit_conversion", "mutation", "argument_order", "resource_lifecycle", "test_coverage",
  "data_integrity", "performance", "api_contract", "other",
]);
export const FindingSchema = z.object({
  id: z.string().min(1), title: z.string().min(1).max(160), category: FindingCategorySchema,
  severity: z.enum(["critical", "high", "medium", "low"]),
  file: z.string().min(1), line: z.number().int().positive(), endLine: z.number().int().positive().optional(),
  explanation: z.string().min(1).max(3000), suggestion: z.string().max(3000).optional(),
  agent: z.enum(["security", "bugs", "tests"]),
});
export const ReviewSchema = z.object({ summary: z.string().max(3000), findings: z.array(FindingSchema).max(60) });
export const AgentOutputSchema = z.object({ findings: z.array(z.object({
  title: z.string().min(1).max(160),
  severity: z.enum(["critical", "high", "medium", "low"]),
  file: z.string().min(1), line: z.number().int().positive(), endLine: z.number().int().positive(), explanation: z.string().min(1).max(3000),
  suggestion: z.string().max(3000).optional(),
})).max(30) });
export const PlanSchema = z.object({ reviewers: z.array(z.enum(["security", "bugs", "tests"])).min(1).max(3) });
const CriticRejectedSchema = z.union([
  z.object({ findingId: z.string(), reason: z.string().min(1).max(1000) }),
  z.object({ id: z.string(), reason: z.string().min(1).max(1000) }),
]);
export const CriticSchema = z.object({
  acceptedIds: z.array(z.string()),
  rejected: z.array(CriticRejectedSchema),
  requestRetry: z.boolean(), summary: z.string().max(3000),
});
export type Finding = z.infer<typeof FindingSchema>;
export type Review = z.infer<typeof ReviewSchema>;
export type AgentName = "planner" | "security" | "bugs" | "tests" | "critic";
export type ReviewerName = Exclude<AgentName, "planner" | "critic">;
export interface AgentTrace {
  agent: AgentName; input: string; output: string; status: "ok" | "failed" | "skipped";
  latencyMs: number; inputTokens: number; outputTokens: number; costUsd: number; guardReservationUsd: number; attempt: number; error?: string;
}
export interface AgentOutcome { findings: Finding[]; status: "ok" | "failed" | "skipped"; error?: string }
export interface ReviewState {
  runId: string;
  pullRequest: { owner: string; repo: string; number: number; diff: string };
  selectedReviewers: ReviewerName[];
  outcomes: Partial<Record<ReviewerName, AgentOutcome>>;
  criticFeedback: string;
  criticRetry: number;
  review?: Review;
  traces: AgentTrace[];
  approval: "pending" | "approved" | "rejected";
  status: "queued" | "reviewing" | "awaiting_approval" | "failed";
  error?: string;
}
