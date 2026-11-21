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
| `open` | `on-failure` | `always` \| `never` \| `on-failure` |
| `title` | `Root cause report` | HTML title |

Screenshots are omitted for API-classified failures. Traces are still copied when Playwright attaches them.

## Copyright

Copyright © 2026 Ivan Kovalyov. All rights reserved.
