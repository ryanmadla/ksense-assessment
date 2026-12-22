# Healthcare API assessment

A TypeScript console application using Node's native `fetch`. There is no UI,
database, or runtime dependency. TypeScript, Node type definitions, and Vitest
are development dependencies.

**Status:** I completed live API evaluation successfully. An AI-assisted
independent recalculation of the saved dataset found no discrepancies across
the three alert lists. My first live assessment submission succeeded with
**HTTP 200, a score of 100/100, 100%, and status PASS**.

## Setup

Requires Node.js 20.12 or newer and npm.

```sh
npm ci
cp .env.example .env
```

I configure `API_BASE_URL`, `API_KEY`, and the documented authentication header
name in `.env`. The client sends the key as that header's value; any required
prefix, such as `Bearer`, belongs in the local value.

I keep the API key and patient snapshots out of Git; `.env` and `.local/` are ignored.

## Scoring rules

Rules are defined in `src/core/risk-scoring.ts` and use Fahrenheit temperatures.

| Metric | Score |
| --- | --- |
| BP: systolic <120 and diastolic <80 | 0 |
| BP: systolic 120–129 and diastolic <80 | 1 |
| BP: systolic 130–139 or diastolic 80–89 | 2 |
| BP: systolic ≥140 or diastolic ≥90 | 3 |
| Temperature ≤99.5°F / 99.6–100.9°F / ≥101°F | 0 / 1 / 2 |
| Age <40 / 40–65 inclusive / >65 | 0 / 1 / 2 |

BP uses the higher component score. An invalid or missing component receives
zero and adds the patient to the data quality list; other valid components still
contribute to total risk. High-risk patients have total risk ≥4. Fever patients
have temperature ≥99.6°F. Alert lists may overlap.

## API contract

Base URL: `https://assessment.ksensetech.com/api`. The client expects:

- GET `/patients` with `page` and `limit` query parameters. Page size must be
  an integer from 1 to the documented maximum of 20; the client defaults to 10.
- Authentication defaults to the `x-api-key` header.
- A page has the documented `data` array shape below.
  `pagination.total` is optional; `page` and `totalPages` are required integers.
- Patient identifiers are strings in `patient_id`; measurement fields are
  `blood_pressure`, `temperature`, and `age`. Temperature uses the API's native
  unit; no conversion is performed. I use thresholds in that same unit.
- POST the three arrays directly to `/submit-assessment`.

```json
{
  "data": [
    { "patient_id": "P001", "blood_pressure": "120/80", "temperature": 98.6, "age": 40 }
  ],
  "pagination": { "page": 1, "totalPages": 1, "total": 1 }
}
```

```json
{
  "high_risk_patients": [],
  "fever_patients": [],
  "data_quality_issues": []
}
```

Pagination retrieves every advertised page; patient count is never hardcoded to
50. Unexpected empty pages, inconsistent counts, changing page totals, repeated
pages, missing IDs, and duplicate IDs stop evaluation rather than silently
producing incomplete alert lists. At most 1,000 pages are accepted.

GET requests are sequential and spaced at least one second apart. HTTP 429,
500, 502, 503, and 504, network failures, and timeouts receive at most four
retries with exponential backoff and jitter. `Retry-After` seconds and HTTP dates
are honored. A requested delay above two minutes stops the run instead of
retrying early. Authentication and other client errors fail immediately.
Requests time out after 15 seconds; redirects are rejected to avoid forwarding
credentials. Endpoint URLs must remain on the configured origin.

Successful HTTP status alone does not establish a valid patient page. The
bounded recovery strategy retries the **same page** when its JSON is unreadable,
its documented envelope is invalid, or its pagination conflicts with previously
accepted pages. These failures share the existing four-retry budget with HTTP
and network failures: at most five attempts per page, with the same pacing and
backoff. No nested retry loop multiplies the budget.

A page is appended only after its entire array and metadata pass validation.
Recovery never filters patient records, salvages part of an invalid page,
advances to the next page early, or guesses alternative envelope formats. The
previous undocumented `patients` alias was removed. Persistent failures abort
retrieval without returning a partial dataset or generating a new snapshot.
This is appropriate for transient response corruption; persistent dataset
changes require a fresh evaluation rather than relaxing completeness checks.

## Validation policy

Validation rejects missing, empty, malformed, nonnumeric, and nonfinite
measurements. Finite numeric values are scored using the assessment's
thresholds, including zero, negative values, and fractional ages. There are no
positivity, integer, safe-integer, or systolic-versus-diastolic ordering checks.
Those restrictions were removed because the documented assessment defines
numeric scoring thresholds without additional physiological validity rules.
Inventing those rules could incorrectly add data quality alerts and replace
otherwise applicable risk scores with zero.

Numeric string parsing is an explicit assumption because the assessment does
not specify a complete string grammar. `parseNumber` accepts an entire trimmed
decimal token with an optional sign, such as `"40"`, `"-1.5"`, `"+120"`, or
`".5"`. A decimal point must be followed by digits. It rejects trailing units,
partial numbers, scientific notation, hexadecimal notation, thousands
separators, and trailing decimal points (`"100."`). Numeric JavaScript values
are accepted whenever finite, regardless of how their original JSON number was
written. Strings are converted using JavaScript number precision. Booleans,
arrays, and objects are never coerced to numbers; blanks never become zero.

BP must contain exactly two numeric components separated by one slash. Both
components use the same `parseNumber` function as age and temperature, so
whitespace, signs, and decimal fractions are handled consistently. Either
missing or invalid component makes the whole BP measurement invalid, scores
it zero, and creates a data quality issue. The other valid measurements still
contribute to total risk.

Patient IDs must be nonblank strings. Whitespace is examined only to detect a
blank ID; accepted IDs are preserved exactly, including surrounding whitespace,
in alert lists and diagnostics. Missing, blank, and non-string IDs cause
evaluation to fail explicitly because no usable alert identifier is available.
Each patient appears at most once in each alert list; lists may overlap.

## Evaluate, review, then submit

```sh
npm run check
npm test
npm run evaluate
```

Evaluation makes GET requests only. It prints counts and writes
`.local/evaluation.json`, containing the patients, effective scoring rules,
alerts, and field-level data quality diagnostics. I used this snapshot for the
independent verification described below. It contains patient data, so I keep
it local.

The following explicit command uses **one API submission attempt**. I completed
the live submission successfully on my first attempt; the command remains here
for reference:

```sh
npm run submit
```

The live API returned **HTTP 200**, an overall score of **100/100**,
**100%**, and status **PASS** on submission attempt **1**.

| Category | Score | Matches |
| --- | ---: | ---: |
| High risk | 50/50 | 20 |
| Fever | 25/25 | 9 |
| Data quality | 25/25 | 8 |

Submission recalculates alerts from the saved patient snapshot and rejects scoring rules
that differ from those used for evaluation, or alerts inconsistent with the snapshot. It makes a single
POST and never retries it, including for rate limits and server errors. A
network failure can leave the outcome unknown, so I would check the assessment's
state before manually running the command again.

The POST response is preserved and validated using the documented
`success`, `message`, and `results` fields. A successful response requires
`success: true`, a string message, finite numeric score and percentage, a
nonblank status string, and a nonempty breakdown containing numeric scores.
Known breakdown counters (`max`, `correct`, `submitted`, `matches`) are validated
as finite numbers when present. Other server fields and breakdown category names
are preserved; the client does not invent category names, score ranges, or a
passing threshold. The CLI displays the server's actual score, percentage,
status (such as `PASS` or `FAIL`), and full breakdown.

Malformed, incomplete, or unsuccessful feedback is an error even after HTTP
2xx. The error retains the body for diagnosis and warns that the attempt may
already have been recorded. HTTP submission errors also retain their response
body. Error messages do not echo arbitrary response content. None of these
conditions triggers an automatic POST retry.

There is no automatic cross-run attempt counter. Each invocation of `submit`
can consume an attempt, so I track the assessment's three-attempt limit separately.

## How I verified this

```sh
npm run check
npm test
```

**Automated tests:** I ran type checking, the production build, and the complete
test suite successfully: **236 tests passed**. The tests cover:

- BP categories with systolic/diastolic disagreement, exact boundaries, and
  maximum combined risk.
- Inclusive and exclusive temperature/age boundaries and alert cutoffs.
- Missing and malformed values, explicit numeric-string parsing assumptions,
  and rejection of nonfinite measurements.
- Regression cases for zero, negative, and fractional measurements, reversed
  or equal BP components, large finite ages, and exact preservation of IDs.
- Overlapping alert lists, multiple quality issues, duplicate and missing IDs.
- Authentication, pagination completeness, rate pacing, bounded retries,
  backoff, both `Retry-After` formats, and timeout handling using mocked fetch.
- Page-size limits, shared recovery budgets for malformed GET responses,
  complete page commits, and rejection of undocumented envelopes.
- Submission response validation and preservation, displayed assessment
  feedback, and single-attempt behavior on every POST failure path.
- A local HTTP server integration test that runs the compiled CLI, verifies
  evaluation performs no POST, checks the snapshot, submits once to the local
  server, and rejects submission after a scoring rule change.

Tests live beside their implementations (`src/**/*.test.ts`); shared patient
fixtures live in `src/__fixtures__/patients.ts`. Production compilation excludes
both tests and fixtures. Development type checking uses `tsconfig.test.json`,
which explicitly includes them by overriding the production exclusions.

Automated tests use fake credentials and do not contact the assessment API.

**Manual review:** I supplied the original assessment screenshots and requested
code reviews against those requirements, including age 40 and 65, mixed BP
categories, and the temperature cutoffs. Those reviews were AI-assisted. I do
not claim a separate human-only, by-hand recalculation of every patient; the
dataset-wide calculation below was performed with AI assistance.

**Live evaluation and AI-assisted independent recalculation:** I completed a
live GET evaluation and then requested an independent audit of
`.local/evaluation.json`. The audit used a separate, read-only calculation with
explicit conditionals. It did not import the application's validation,
risk-scoring, or alert-generation functions, or use the saved scoring rules to
calculate results. It made no API requests and submitted nothing.

| Result | Independent calculation | Saved evaluation |
| --- | ---: | ---: |
| Patients | 47 | 47 |
| High-risk patients | 20 | 20 |
| Fever patients | 9 | 9 |
| Data quality issues | 8 | 8 |

I received exact matches for the patient IDs in all three independently
recalculated alert lists, including their order. The audit found **47 unique,
nonblank patient IDs**, no duplicate records by ID, and no duplicate or unknown
IDs in the alert lists. All 12 BP readings whose components fell into different
categories used the higher category correctly. The eight quality issues were
malformed or incomplete BP readings, a missing BP field, a null or nonnumeric
age, and a nonnumeric temperature; the saved diagnostics agreed with the audit.

Representative calculations from that independent report are below. These are
AI-assisted verification examples, not a claim of a separate manual audit.

| Patient | BP → score | Temperature → score | Age → score | Total | Alerts |
| --- | --- | --- | --- | ---: | --- |
| DEMO001 | 120/80 → 2 | 98.6 → 0 | 45 → 1 | 3 | None |
| DEMO007 | 150/95 → 3 | `TEMP_ERROR` → 0 | 41 → 1 | 4 | High risk, quality |
| DEMO008 | 125/82 → 2 | 102.3 → 2 | 59 → 1 | 5 | High risk, fever |
| DEMO012 | 180/110 → 3 | 103.2 → 2 | 89 → 2 | 7 | High risk, fever |
| DEMO020 | 165/88 → 3 | 98.1 → 0 | 82 → 2 | 5 | High risk |
| DEMO023 | `150/` → 0 | 99.7 → 1 | 54 → 1 | 2 | Fever, quality |
| DEMO037 | 120/78 → 1 | 104.1 → 2 | 39 → 0 | 3 | Fever only |

**Limitations and further testing:** The live dataset contains exact systolic
thresholds of 120, 130, and 140 and diastolic thresholds of 80 and 90. It contains
no patients aged exactly 40 or 65 and no temperatures exactly 99.5, 99.6, 100.9,
or 101°F. I cover those missing exact boundaries with automated tests rather
than claiming that the live dataset exercises them.

The snapshot's IDs span DEMO001–DEMO048 with DEMO011 absent. I do not treat that
gap, or the count of 47 versus approximately 50, as proof of missing records.
The client checks pagination during retrieval, but the saved snapshot contains
no pagination metadata with which the independent audit could establish full
API dataset completeness. With more time, I would retain per-page metadata for
an independent completeness audit and expand simulated interrupted-body and
changing-dataset cases. The saved-patient alert audit is complete, and the live
assessment confirmed all three alert lists with a first-attempt score of
100/100 (100%, PASS; HTTP 200). This grading result does not replace the
independent pagination-completeness evidence absent from the saved snapshot.

## AI usage

I used both ChatGPT and OpenAI Codex for planning, requirements discussions,
code review, project setup, implementation, tests, documentation, and the
independent recalculation described above.

I requested the architecture changes: first moving tests beside their
implementations and shared fixtures into `src/__fixtures__/`, then organizing
the single package into `core/`, `services/`, and `config/` with orchestration in
`src/index.ts`. I asked that core business logic remain independent of network
services and that no monorepo, workspaces, dependencies, or unnecessary
abstractions be introduced.

Code review identified issues despite passing tests. The initial tests either
encoded additional assumptions or did not cover the missing behavior:

- I removed undocumented physiological restrictions, including systolic greater
  than diastolic, positive BP and temperature values, and nonnegative integer
  ages. I retained missing/malformed/nonnumeric/nonfinite checks, reused numeric
  parsing for both BP components, preserved patient IDs exactly, and added
  threshold-based regression tests.
- I corrected the API client discarding submission feedback. It now preserves
  and validates the response and displays the actual score, percentage, status,
  and breakdown, without automatically retrying POST requests. I verified this
  behavior with mocked responses and a local server before the successful
  first-attempt live submission.
- I improved GET recovery to retry the same page within one bounded budget for
  transport, JSON, and envelope failures, without filtering records or guessing
  undocumented formats. I also enforced the documented maximum page size of 20
  and added regression tests for both changes.

An initial illustrative age rule also incorrectly gave age 40 a score of zero.
After the supplied screenshot clarified the rule, I corrected it to one and
verified ages 39, 40, 41, 65, and 66 with automated boundary tests. Passing tests
alone did not establish agreement with the assessment; requirements review and
the AI-assisted independent dataset audit provided additional checks.

## Project layout

```text
src/
  core/
    types.ts         Patient, scoring, and alert types
    validation.ts    Measurement normalization and data quality checks
    risk-scoring.ts  Metric and total risk scores
    alerts.ts        Three alert lists and quality diagnostics
    *.test.ts        Core unit tests
  services/
    api.ts           Authentication, pagination, pacing, retries, and POST
    api.test.ts      Mocked API tests
    types.ts         Submission feedback and receipt types
  config/
    environment.ts   API settings from environment variables
    environment.test.ts
  index.ts           Evaluate and submit console commands
  index.test.ts      Local CLI integration test
  __fixtures__/
    patients.ts      Shared test patients and rules
    submission.ts    Documented submission feedback example
```

I adapted the layered architecture I use professionally, where my existing
projects use a monorepo. For this assessment, I intentionally chose a single
package: one console application does not need workspace coordination or
multiple package boundaries. I kept the separation of responsibilities while
avoiding that additional setup.

I co-located tests with their implementations so related behavior and regression
coverage are easy to find and maintain together. Shared fixtures remain in
`src/__fixtures__/`; production compilation excludes both tests and fixtures.

Core modules are pure business logic and import neither services nor environment
configuration. The API service uses core types; `index.ts` loads configuration
and orchestrates the service and core functions. Node's `--env-file=.env` loads
the file before configuration is read.

I treat the GitHub repository URL and assessment submission as separate
deliverables. This application does not create a remote repository.
