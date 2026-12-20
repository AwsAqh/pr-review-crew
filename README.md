# PR Review Crew

PR Review Crew helps a developer review a pull request diff. A planner sets the focus, specialist agents examine the change in parallel, and a critic checks their proposed findings against the changed lines. A person makes the final decision.

## Presentation

Open the [PowerPoint walkthrough](outputs/PR-Review-Crew.pptx) for the workflow, local setup, AgentGuard budget, and the real PR run. A [narrated video](outputs/PR-Review-Crew-Explained.mp4) covers the same concepts.

## What is implemented

The project uses TypeScript, Express, LangGraph and Zod. AgentGuard checks the run budget before each model call. The API keeps runs in memory and records approval decisions. The current build has no GitHub posting integration, React interface or PostgreSQL persistence.

## Workflow

```mermaid
flowchart TD
  A[PR diff] --> B[Planner]
  B --> C[Bugs]
  B --> D[Security]
  B --> E[Tests]
  C --> F[Critic]
  D --> F
  E --> F
  F -->|At most one retry| C
  F -->|At most one retry| D
  F -->|At most one retry| E
  F --> G[Human decision]
  H[AgentGuard budget] -. checks each model call .-> B
  H -.-> C
  H -.-> D
  H -.-> E
  H -.-> F
```

The agents use different instructions with the configured model. LangGraph controls execution and Zod validates response structure. The critic can reject unsupported findings. If the critic fails, the API withholds unverified findings.

## Run locally

Install Node.js 20 or newer and obtain an OpenRouter API key. In PowerShell, run the following from the project folder.

```powershell
npm install
$env:OPENROUTER_API_KEY = "YOUR_KEY"
$env:MODEL = "openrouter/free"
npm run dev
```

The service listens on port 3000 by default. Keep the key in your terminal environment and out of repository files. You can also use `OPENAI_API_KEY` with an OpenAI model.

## Submit a review

The API accepts a repository name, PR number and diff. For example, with GitHub CLI available, fetch a public PR diff and send it to the local service.

```powershell
gh pr diff 7391 --repo fastify/fastify | Set-Content -Encoding utf8 .\pr.diff
$body = @{
  owner = "fastify"
  repo = "fastify"
  number = 7391
  diff = Get-Content -Raw .\pr.diff
} | ConvertTo-Json -Depth 5
$review = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/reviews -ContentType "application/json" -Body $body
$review.review
$review.traces
```

Inspect a saved run with `GET /api/reviews/:runId`. Record a decision with `POST /api/reviews/:runId/approval` and a JSON body containing `{"decision":"approve"}` or `{"decision":"reject"}`. This records the decision in memory. It does not post a GitHub review.

## AgentGuard and time limits

For free OpenRouter models, the project defaults to a run budget of $0.00001. Each call reserves $0.000001 as an internal meter unit. The provider price for a free model is $0. For paid models, set `MAX_RUN_COST_USD`, `INPUT_USD_PER_MILLION` and `OUTPUT_USD_PER_MILLION` using the provider's rates.

The current implementation reserves and settles estimated cost. It does not reconcile against provider billing, so the paid model limit depends on those estimates. Configure `AGENT_MAX_TOKENS`, `AGENT_TIMEOUT_MS` and `REVIEW_TIMEOUT_MS` to adjust limits. Traces contain the agent input and output, latency, estimated token counts, cost estimate and reservation.

## Real PR run

We ran the graph against [Fastify PR #7391](https://github.com/fastify/fastify/pull/7391) using `liquid/lfm-3-1.7b:free` through OpenRouter. The helper invoked the exported graph directly because the desktop shell proxy intercepted the local HTTP request.

| Component | Observed result |
| --- | --- |
| Planner | Completed in 21.3 seconds |
| Bugs, security and tests | Each timed out at 60 seconds |
| Critic | Timed out at 60 seconds |
| Total elapsed | 141.4 seconds |
| Verified findings | 0 |
| Provider price | $0 |
| AgentGuard reservations | Up to $0.000005 in internal meter units |

The run ended without verified findings. It cannot establish review quality. No GitHub comment or merge occurred. Trace token fields use prompt length and the configured output limit as estimates, and do not report actual provider usage.

## Evaluate the crew

With the service running in one terminal, run the evaluation in another.

```powershell
npm run eval
```

The harness compares a single reviewer with the crew on 15 planted issues and five clean changes. It reports recall, precision, false positives, estimated cost and elapsed time, and writes `eval-results.json`. The scorer matches expected files and diagnostic terms, so inspect borderline cases manually. Set `EVAL_BASE_URL` or `EVAL_OUTPUT` to change the service URL or report path.


### Partial free-model run (pre-dedupe sample)

This table records the original pre-dedupe sample for transparency. The crew row is historical, not a current result, and the table is not a complete benchmark.

| Strategy | Cases complete | Scorer matches on planted cases | Scorer false-positive findings | Precision from completed rows | Recall | Clean diffs flagged | Mean case time | Estimated cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Single reviewer | 20/20 | 15/15 | 2 | 15/17 (88.2%) | 15/15 (100%) | 2/5 | 11.3 s | $0.00 |
| Crew | 3/20 | 3/3 completed planted cases | 5 | 3/8 (37.5%) on completed rows | 3/15 dataset coverage; incomplete | — (no clean case completed) | 44.7 s | $0.00 |

**What the 8 findings were.** They were repeated reports of the same three planted bugs: three reports for bug-01, three for bug-02, and two for bug-03. The scorer keeps its duplicate penalty because reviewers would see those repeats; it counts one match per planted case, so five repeated reports count as false-positive findings.

**Recall caveat.** The scorer's 15/15 single-reviewer recall is an upper bound because a match needs only the expected file and one expected term. A manual spot-check confirmed the first three findings; the remaining cases were not individually adjudicated.

**What changed.** The app assigns a stable issue category from finding text. The critic is instructed to keep one finding per defect, then code merges accepted findings with the same normalized file, overlapping line ranges, and category. The eval runner can reset selected crew rows and retry one transient case failure after 1.5 seconds.

**Why there are no new results yet.** A targeted rerun got HTTP 400 from NVIDIA's function-call endpoint; no crew case completed. The checkpoint has 20/20 single cases and 0/20 crew cases. Remove this temporary outage note after a successful rerun.

Successful free-model calls have estimated cost $0.00; this is the app's estimate, not an OpenRouter billing export. The prior 3/20 crew rows above are historical pre-dedupe results, not current checkpoint results.
Commands to rerun the three previous crew cases with the updated critic and dedupe (set your own key in the current PowerShell session; do not commit it):

```powershell
$env:OPENROUTER_API_KEY = "YOUR_KEY"
$env:MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free"
$env:MAX_RUN_COST_USD = "0.00001"
$env:INPUT_USD_PER_MILLION = "0"
$env:OUTPUT_USD_PER_MILLION = "0"
$env:AGENT_MAX_TOKENS = "1000"
$env:AGENT_TIMEOUT_MS = "120000"
$env:MODEL_MAX_RETRIES = "0"
$env:EVAL_CASE_IDS = "bug-01-null-deref,bug-02-inverted-auth,bug-03-off-by-one"
$env:EVAL_RESET_CREW_IDS = "bug-01-null-deref,bug-02-inverted-auth,bug-03-off-by-one"
$env:EVAL_MAX_PROVIDER_CALLS = "50"
$env:EVAL_CASE_RETRIES = "1"
$env:EVAL_RETRY_DELAY_MS = "1500"
npm run eval
```

The runner resumes from `eval-progress.json` when the model and dataset size match. With the same model, the current checkpoint needs all 20 crew cases, about 100 calls before retries, or roughly two days at OpenRouter's documented 50 free requests per day. If you switch models, use a fresh checkpoint and rerun both strategies: about 120 calls total (20 single-agent and 100 crew) before retries. OpenRouter says the daily limit becomes 1,000 free-model requests after purchasing at least $10 in credits. See the [OpenRouter free-model limits](https://openrouter.ai/docs/faq). The model was selected for its agent workflow and coding focus; see its [OpenRouter model page](https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free). For a portfolio benchmark, finish all 20 cases for both strategies and use the generated full report.