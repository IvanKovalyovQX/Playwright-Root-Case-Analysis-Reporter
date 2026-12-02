# playwright-rca-reporter

Heuristic Playwright reporter: clusters failures by root cause, writes a self-contained HTML report, and copies traces. No AI. 

## Install

```bash
pnpm add -D playwright-rca-reporter
# or: npm i -D playwright-rca-reporter
```

## Connect to any Playwright project

`playwright.config.ts`:

```ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  reporter: [
    ["list"],
    [
      "playwright-rca-reporter",
      {
        outputFolder: "rca-report",
        open: "never",
        title: "Root cause report",
      },
    ],
  ],
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
```

CLI:

```bash
npx playwright test
npx playwright show-report rca-report
```

## Options

| Option | Default | Description |
| --- | --- | --- |
| `outputFolder` | `rca-report` | Report directory |

Environment: `RCA_OUTPUT_FOLDER` overrides `outputFolder` and disables opening (used by `playwright-heal auto` validation runs, where `--reporter` cannot pass options).
| `open` | `on-failure` | `always` \| `never` \| `on-failure` |
| `title` | `Root cause report` | HTML title |

Screenshots are omitted for API-classified failures. Traces are still copied when Playwright attaches them.

## Report

`index.html` is a self-contained master-detail dashboard (dark and light theme): run card (run number, branch,
commit, workers, duration; Export JSON / HTML, Copy Markdown summary), KPI row (pass rate with the change against
the previous run, root causes vs. raw diagnostics, classification tags, auto-healer status, average / p95 duration
and slowest spec), pass-rate trend and failure hotspots, a filter toolbar (status, tags, search by title / file /
hash, "Group paired diagnostics" toggle) and an inspector with **Overview & Diff**, **Network & Payload** (or DOM &
Trace) and **Steps & History** tabs. Everything is rendered and escaped up front; the page reads without JavaScript.

### Root causes and raw diagnostics

One failure can trigger several diagnostics: `expect(response.status()).toBe(400)` after an API call is both an
`ASSERTION` and an `API` diagnostic. `data.json` keeps every raw diagnostic (`rawDiagnostics`, each with a stable
12-character hash) and groups them per test + file + failing line into `issues` (one root cause each) with:

| Field | Meaning |
| --- | --- |
| `tags` | `ASSERTION`, `API`, `LOCATOR`, `TIMEOUT`, `NETWORK`, `OTHER`, plus `SENSITIVE` for auth / role / permission checks, 401/403 and tests tagged `@security` / `@sensitive` |
| `severity` | `CRITICAL` (sensitive), `HIGH` (5xx or product-layer data mismatch), `MEDIUM` (other API, locator, timeout, assertion), `LOW` |
| `healable` | `true` only for pure locator drift (`LOCATOR` without `SENSITIVE`, `ASSERTION` or `API`); otherwise `healerGuardrailReason` says why |
| `diff` | Expected / actual parsed from the error (labelled values, `toEqual` diffs, HTTP status, locator timeouts) |
| `codeFrame` | ±3 source lines around the failing line (from the file under the working directory, else Playwright's snippet) |
| `attachments` | Request / response payloads and DOM / error-context snapshots from text attachments, and the trace path |

Text attachments (`testInfo.attach(name, { body, contentType: "application/json" })`, any `text/*`, JSON, XML,
YAML or Markdown) are inlined with credentials redacted (password / token / secret / cookie / API-key fields, auth
headers, bearer tokens, JWTs) and cut at 8 KB. Names with `request` / `payload`, `response` / `body` and
`error-context` / `aria` / `snapshot` / `dom` fill the request, response and DOM slots of the inspector. Source lines in snippets and
code frames are shown as they are in the test file. A test with a `healed` annotation counts as healed.

### History

Each run appends a summary to `history.json` in the output folder (last 20 runs). The report uses it for the trend
chart, the pass-rate change and the 7-run stability of each test. The run number, branch and commit come from
`GITHUB_RUN_NUMBER`, `GITHUB_HEAD_REF` / `GITHUB_REF_NAME` and `GITHUB_SHA`, or from `RCA_RUN_ID`, `RCA_BRANCH`
and `RCA_COMMIT`.

## Landing page for several reports (`rca-site`)

To publish several reports together (for example one per Playwright project on GitHub Pages):

```bash
rca-site --out site --suite api=api-report/rca-report --suite e2e=e2e-report/rca-report \
  [--title "Root cause reports"] [--run-label "Run #42"] [--run-url <url>] [--commit <sha>] [--commit-url <url>]
```

Each report is copied to `site/<name>/` and `site/index.html` shows one card per suite (status, passed / failed /
known failures / flaky / skipped, pass rate, top root causes) in the report's own styles and theme. A missing
suite is shown as "not run"; the command exits 1 when there is no report at all. Also available as
`renderIndex(suites, options)`.

CI jobs start from a clean folder, so each report holds only its own run. `--previous <dir>` points at the previously
published site (for example restored from a cache): each suite's `history.json` is merged with
`<dir>/<name>/history.json` and the suite page is re-rendered with the multi-run trend; the landing page shows the
last runs as a strip of dots.

## License

Copyright © 2026 Ivan Kovalyov. All rights reserved. See [LICENSE](LICENSE).

## Markdown summary

Next to `index.html` and `data.json` the reporter writes `summary.md`: totals, deduplicated root causes first (with
`[CRITICAL]` / `[HIGH]` / … and `[HEALABLE]` badges and a collapsed, redacted expected / actual and source line),
then shared root causes and failed tests, without raw error text, stdout or attachments. On GitHub Actions (`GITHUB_STEP_SUMMARY` set) it is also added to
the run's Summary page. `RCA_REPORT_URL` adds a link to the full report. Tests that fail as expected
(`test.fail()`) count as passed and are shown as "Known failures". The renderer is exported as `renderMarkdown`.
