#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { appendHistory, historyEntry, readHistory } from "./history";
import { renderReport } from "./html";
import { renderIndex, type SiteSuite } from "./site";
import type { ReportPayload } from "./types";

/**
 * Build a static site from one or more rca-report folders:
 *   rca-site --out site --suite api=path/to/api/rca-report --suite e2e=path/to/e2e/rca-report
 *            [--title ".."] [--run-label "Run #42"] [--run-url URL] [--commit SHA] [--commit-url URL]
 *            [--previous <dir of the previously published site>]
 * Each report is copied to <out>/<name>/ and <out>/index.html links them. A suite whose folder is
 * missing is shown as "not run". Exits 1 when no report exists at all.
 * With --previous, each suite's history.json is merged with <previous>/<name>/history.json and the suite page
 * is re-rendered, so it shows the multi-run trend chart and per-test stability dots.
 */

const USAGE = "usage: rca-site --out <dir> --suite <name>=<rca-report dir> [--suite ...] [--title ..] [--run-label ..] [--run-url ..] [--commit ..] [--commit-url ..] [--previous <dir>]";

function main(argv: string[]): number {
  const args = parseArgs(argv);
  if ("error" in args) {
    console.error(`rca-site: ${args.error}\n${USAGE}`);
    return 2;
  }
  fs.mkdirSync(args.out, { recursive: true });
  const suites: SiteSuite[] = [];
  for (const { name, dir } of args.suites) {
    const payload = readPayload(dir);
    let history: SiteSuite["history"];
    if (payload) {
      const target = path.join(args.out, name);
      fs.cpSync(dir, target, { recursive: true });
      history = readHistory(path.join(dir, "history.json"));
      if (args.previous) {
        const previous = readHistory(path.join(args.previous, name, "history.json"));
        history = appendHistory([...previous, ...history], historyEntry(payload));
        fs.writeFileSync(path.join(target, "history.json"), JSON.stringify(history), "utf8");
        fs.writeFileSync(path.join(target, "index.html"), renderReport(payload, { history }), "utf8");
      }
      console.log(`rca-site: ${name} → ${target}/${history.length > 1 ? ` (${history.length} runs of history)` : ""}`);
    } else {
      console.log(`rca-site: ${name}: no report in ${dir} (shown as "not run")`);
    }
    suites.push({ name, href: `${name}/`, payload, history });
  }
  if (!suites.some((suite) => suite.payload)) {
    console.error("rca-site: no RCA report found for any suite; nothing to publish");
    return 1;
  }
  fs.writeFileSync(path.join(args.out, "index.html"), renderIndex(suites, args.options), "utf8");
  console.log(`rca-site: ${path.join(args.out, "index.html")}`);
  return 0;
}

type Args = { out: string; previous?: string; suites: Array<{ name: string; dir: string }>; options: Parameters<typeof renderIndex>[1] };

function parseArgs(argv: string[]): Args | { error: string } {
  const suites: Args["suites"] = [];
  const options: NonNullable<Args["options"]> = {};
  let out: string | undefined;
  let previous: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) return { error: `${flag} needs a value` };
    i += 1;
    switch (flag) {
      case "--out": out = value; break;
      case "--previous": previous = value; break;
      case "--title": options.title = value; break;
      case "--run-label": options.runLabel = value; break;
      case "--run-url": options.runUrl = value; break;
      case "--commit": options.commit = value; break;
      case "--commit-url": options.commitUrl = value; break;
      case "--suite": {
        const match = value.match(/^([a-z0-9][a-z0-9-]{0,30})=(.+)$/i);
        if (!match) return { error: `--suite must be <name>=<dir> with a simple name, got "${value}"` };
        suites.push({ name: match[1], dir: match[2] });
        break;
      }
      default: return { error: `unknown option ${flag}` };
    }
  }
  if (!out) return { error: "--out is required" };
  if (!suites.length) return { error: "at least one --suite is required" };
  return { out, previous, suites, options };
}

/** data.json of a report folder, or undefined when missing/invalid (shown as "not run"). */
function readPayload(dir: string): ReportPayload | undefined {
  const file = path.join(dir, "data.json");
  if (!fs.existsSync(file) || !fs.existsSync(path.join(dir, "index.html"))) return undefined;
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<ReportPayload>;
    if (!data || typeof data !== "object" || !Array.isArray(data.tests) || !Array.isArray(data.clusters) || !data.totals) {
      console.warn(`rca-site: ${file} is not an RCA report`);
      return undefined;
    }
    return data as ReportPayload;
  } catch (error) {
    console.warn(`rca-site: cannot read ${file}: ${(error as Error).message}`);
    return undefined;
  }
}

process.exitCode = main(process.argv.slice(2));
