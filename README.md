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

On 2026-12-19, the harness was run with NVIDIA Nemotron 3 Ultra Free through OpenRouter. This table records the original pre-dedupe sample only; it is retained so the scorer penalty remains visible. After resetting the three old crew rows, two attempts ended with `Connection error`. A later attempt and a separate minimal tool-call probe both got HTTP 400; the OpenRouter error body said the Nvidia function endpoint was degraded and could not be invoked. The public OpenRouter site and models API returned HTTP 200, so the remaining failure is specific to this model provider route. No crew case completed after the changes. The current checkpoint contains all 20 single-agent cases and 0 of 20 crew cases. The historical rows below are not current results or a complete benchmark.

| Strategy | Cases complete | Scorer matches on planted cases | Scorer false-positive findings | Precision from completed rows | Recall | Clean diffs flagged | Mean case time | Estimated cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Single reviewer | 20/20 | 15/15 | 2 | 15/17 (88.2%) | 15/15 (100%) | 2/5 | 11.3 s | $0.00 |
| Crew | 3/20 | 3/3 completed planted cases | 5 | 3/8 (37.5%) on completed rows | 3/15 dataset coverage; incomplete | — (no clean case completed) | 44.7 s | $0.00 |

The scorer matches an expected file and at least one expected diagnostic term. Its 15/15 single-reviewer recall is an upper bound, not proof that every finding is correct; a manual spot-check of the first three planted cases confirmed those findings, but the other cases were not individually adjudicated. In the crew sample, the 8 findings were duplicates of the same three underlying bugs: three reports for bug-01, three for bug-02, and two for bug-03. The scorer counts only one match per planted case, so it labels the five repeated reports as false-positive findings. This points to a critic deduplication gap, not five distinct spurious bugs. The app now assigns each finding a stable issue category from its title and explanation. The critic is instructed to keep one clearest finding per defect, and a deterministic post-critic pass merges findings with the same normalized file, overlapping line ranges, and category. The targeted rerun has not completed: two requests failed with `Connection error`; a later inference request and minimal tool-call probe both returned HTTP 400 because the Nvidia function endpoint reported degraded status. No new crew row has been scored. These remain heuristic scorer results, not human-adjudicated findings. The single reviewer used 20 completed model calls. The three completed crew cases each used five calls and took 61.6, 39.1 and 33.4 seconds. A later crew case exceeded the 60-second per-agent timeout and was not scored. The harness retained the checkpoint at `eval-progress.json`; it did not write `eval-results.json`. Cost is the app's estimate for successful free-model calls, not an OpenRouter billing export. Crew precision is calculated only on its three completed rows, and crew recall is incomplete; do not compare those partial values with the full single-reviewer score.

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
$env:EVAL_RESET_CREW_IDS = "bug-01-null-deref,bug-02-inverted-auth,bug-03-off-by-one"
$env:EVAL_MAX_PROVIDER_CALLS = "50"
$env:EVAL_CASE_RETRIES = "1"
$env:EVAL_RETRY_DELAY_MS = "1500"
npm run eval
```

The runner resumes from `eval-progress.json` when the model and dataset size match. All 20 crew cases remain in the current checkpoint; at the observed five calls per case, that is about 100 calls before any retry calls, or roughly two days under OpenRouter's documented 50 free requests per day. OpenRouter says the daily limit becomes 1,000 free-model requests after purchasing at least $10 in credits. See the [OpenRouter free-model limits](https://openrouter.ai/docs/faq). The model was selected for its agent workflow and coding focus; see its [OpenRouter model page](https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free). For a portfolio benchmark, finish all 20 cases for both strategies and use the generated full report.