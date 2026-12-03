# rag-regression-lab

> **Demo project, demo pipeline.** This repository is a portfolio demo, so its CI is a demo too. To save GitHub Actions minutes it does not run on every push or pull request: it runs on a schedule, on the 1st and 16th of each month (about every 15 days), and on demand from the Actions tab. To use it as a real gate, add `push` and `pull_request` triggers back to the workflow. GitHub pauses scheduled workflows after 60 days without repository activity; re-enable them from the Actions tab.

When a RAG change makes answers worse, a single "quality score" tells you *that* something broke, not *where*.
This repo evaluates a small RAG pipeline layer by layer (**access, freshness, retrieval, generation, citations**)
and, when a candidate regresses against a baseline, names the layer that broke.

The scenario is an internal HR/IT policy assistant for a fictional company: 34 short policy documents with
versions, effective dates and ACL groups, 6 users with different group memberships, and 42 labeled questions.
Everything runs offline and deterministically: BM25 retrieval implemented in the repo, an extractive generator,
no embeddings, no API keys.

## Quick start

Node 22.

```bash
npm ci
npm test          # unit tests + end-to-end tests over the real corpus
npm run demo      # injects 5 regressions and checks each is blamed on the right layer
```

`npm run demo` prints a table like this (and writes the full report to `out/demo-report.md`):

```
| Injected regression | Expected layer | Attributed layer | Regressed questions | Result |
|---|---|---|---|---|
| bad-chunking        | retrieval  | retrieval  | 31 | OK |
| stale-index         | freshness  | freshness  | 19 | OK |
| acl-filter-dropped  | access     | access     | 20 | OK |
| citation-off-by-one | citations  | citations  | 34 | OK |
| prompt-example-leak | generation | generation | 35 | OK |
```

It exits 1 if any injected regression is attributed to the wrong layer.

## What each layer checks

Each question is checked on all five layers. The checks use the corpus metadata as ground truth,
independently of the pipeline's own filters.

| Layer | A question fails when | Run metrics |
|---|---|---|
| access | a retrieved chunk comes from a document none of the user's groups may read, or the answer quotes such a document | access violations |
| freshness | a retrieved chunk comes from a version that is superseded, or not yet in force, on the date the question is asked | stale chunks |
| retrieval | no chunk from the relevant policy is in the top k, or no retrieved chunk contains an expected fact | recall@k, MRR, evidence recall |
| generation | the answer makes a claim no retrieved chunk supports, misses an expected fact, refuses an answerable question, or answers one it should refuse | grounded-claim rate |
| citations | a claim has no citation, cites a chunk that was not retrieved, or none of its cited chunks supports it | citation precision |

"Supports" means at least 80% of the claim's content words occur in the chunk (`SUPPORT_THRESHOLD` in
`src/eval/layers.ts`). Facts are matched as case-insensitive substrings.

## How attribution works

`compareRuns` (`src/eval/compare.ts`) looks at each question in both runs:

1. A question **regresses** when a layer that passed in the baseline fails in the candidate. Layers that already
   failed in the baseline are not counted, so known failures do not hide or fake a regression.
2. The question is attributed to the **earliest** newly failing layer in the order
   `access -> freshness -> retrieval -> generation -> citations`. Eligibility comes first (may this content be
   used at all?), then relevance, then what the generator wrote, then how it was cited. A stale index usually also
   breaks retrieval and generation for the same question; those show up as "also failing downstream", not as the cause.
3. The run's **root-cause layer** is the one with the most attributed regressions (ties go to the earlier layer).
   The report also shows the per-layer counts and metric deltas, so a mixed regression is visible as mixed.

## The injected regressions

Defined in `src/rag/configs.ts` as one-field changes to the baseline config:

| Name | Change | Why it breaks that layer |
|---|---|---|
| bad-chunking | fixed 8-word windows instead of paragraph chunks | facts such as "three days per week" are cut across chunks, so retrieved chunks no longer contain the evidence |
| stale-index | index built from a 2025-06-30 snapshot | newer policy versions are missing, so superseded versions are served as current |
| acl-filter-dropped | ACL filter disabled in the retriever | HR-only and manager-only chunks reach the context of users outside those groups |
| citation-off-by-one | citation renderer uses the next chunk's id | answers stay correct, but each sentence cites a chunk that does not support it |
| prompt-example-leak | response template appends a fixed example sentence | every answer gains an unsupported, uncited claim |

The results are not perfectly clean, and the report says so. For bad-chunking, 19 regressions are attributed to
retrieval and 12 to generation (the evidence was retrieved, but the generator now extracts sentence fragments).
For stale-index, 4 of the 19 are retrieval: `salary-bands` became effective after the snapshot, so it is simply
absent rather than stale. The tests require the expected layer to explain more than half of the regressions and
no layer upstream of it to regress at all.

## The baseline is not perfect

The baseline passes 40 of 42 questions. The two failures are kept because they are realistic and instructive:

- **q08** "What is the minimum passphrase length?" The policy says "at least 14 characters long". There is no
  word overlap between "minimum ... length" and the policy sentence, so the extractive generator refuses.
- **q09** "Do I have to rotate my password every 90 days?" The answer quotes the home office stipend sentence
  ("...within the first 90 days"). It is grounded and correctly cited, and still wrong. This is why generation
  correctness and citation faithfulness are scored separately.

## Commands

| Command | What it does |
|---|---|
| `npm test` | Vitest: unit tests per module plus end-to-end tests on `data/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run eval -- --config <name>` | Evaluates one config (`baseline`, `bad-chunking`, `stale-index`, `acl-filter-dropped`, `citation-off-by-one`, `prompt-example-leak`) and writes `out/<name>.json` |
| `npm run compare -- <baseline.json> <candidate.json> [--report file.md]` | Prints the attribution report; exits 1 if anything regressed |
| `npm run check` | Evaluates the current baseline config and compares it with the committed `baselines/baseline.json`; exits 1 on any regression |
| `npm run demo` | Runs the baseline and all injected regressions and checks the attributions |
| `npm run baseline:update` | Regenerates `baselines/baseline.json` after an intentional change |

Example: evaluate one regression and compare it yourself.

```bash
npm run eval -- --config baseline
npm run eval -- --config stale-index
npm run compare -- out/baseline.json out/stale-index.json   # exits 1, root cause: freshness
```

## Optional LLM generator

The extractive generator is the default and the only one CI uses. To score a real model with the same layer
checks, point the pipeline at any OpenAI-compatible `/chat/completions` endpoint (a hosted provider, or a local
server such as Ollama):

```bash
RAG_GENERATOR=llm RAG_LLM_BASE_URL=http://localhost:11434/v1 RAG_LLM_MODEL=llama3.1 \
  npm run eval -- --config baseline --out out/llm.json
npm run compare -- baselines/baseline.json out/llm.json
```

`RAG_LLM_API_KEY` is sent as a bearer token when set. The prompt asks for `[chunk-id]` citations and the exact
refusal sentence; the evaluator does not give a model any leniency for paraphrasing beyond the 80% word-support
threshold. Only the request/response handling is unit-tested (with a fake `fetch`); no model output is checked in.

## Layout

```
data/corpus/*.md       34 policy documents: front matter (id, family, version, effective, supersedes, acl) + body
data/users.json        6 users and their groups
data/questions.json    42 questions: user, optional asOf date, relevant families + expected facts, or expectAbstain
src/rag/               text utils, chunker, BM25, retriever (version + ACL filters), extractive and LLM generators,
                       pipeline, baseline and injected-regression configs
src/eval/              dataset loader, answer/citation parser, per-layer checks, run summary, comparison, report
src/cli/               eval, compare, check, demo
baselines/baseline.json  committed reference run used by the CI gate
test/                  Vitest suites
```

## CI

`.github/workflows/ci.yml` runs on the 1st and 16th of each month and on demand: `npm ci`, typecheck, tests, the
regression gate (`npm run check`, which also writes its report to the job summary), and the demo. The demo
report is uploaded as an artifact. No secrets are needed.

## Design decisions and limits

- **BM25 + extractive generation** keep CI deterministic and free. The price is lexical matching: paraphrased
  questions can miss (see q08). The evaluator does not depend on this; it only sees retrieved chunks and the
  answer text, which is why the optional LLM generator can be scored the same way.
- **Freshness is checked on the retrieved context**, not only on the citations: a stale chunk in the prompt is a
  risk even if the current answer happens not to cite it. The pipeline picks versions from its own index
  metadata (highest version in force); the evaluator derives them separately from `supersedes` links, so a bug
  in one is not mirrored in the other.
- **Questions carry an `asOf` date.** q03 asks about remote work in 2025 and expects the v1 answer; the
  parental-leave v3 document is dated 2027 and must not be served yet.
- **Access is checked on context and on the answer.** The answer check catches restricted sentences that reach
  the output by another path (a shared cache, a prompt bug); it only detects verbatim quotes, not paraphrases.
- **Word-overlap support** is a proxy for entailment. It catches the regressions above, but a fluent paraphrase
  can fall under 80%, and a claim that negates its source with the same words would pass. An NLI model or
  LLM judge would be the next step for the generation and citation layers.
- The corpus, users and company ("Northwind") are fictional.
