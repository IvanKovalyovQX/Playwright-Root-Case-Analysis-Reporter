import RcaReporter from "./reporter";
import { groupIssues } from "./analyze";
import { renderReport } from "./html";
import { renderMarkdown } from "./markdown";
import { renderIndex } from "./site";
import { css as reportCss } from "./html";

export { RcaReporter, groupIssues, renderIndex, renderMarkdown, renderReport, reportCss };
export type { SiteOptions, SiteSuite } from "./site";
export type {
  GroupedIssue,
  RawDiagnostic,
  RcaReporterOptions,
  ReportPayload,
  RootCause,
  RunHistoryEntry,
} from "./types";
export default RcaReporter;

module.exports = RcaReporter;
module.exports.default = RcaReporter;
module.exports.RcaReporter = RcaReporter;
module.exports.renderMarkdown = renderMarkdown;
module.exports.renderIndex = renderIndex;
module.exports.reportCss = reportCss;
module.exports.renderReport = renderReport;
module.exports.groupIssues = groupIssues;
