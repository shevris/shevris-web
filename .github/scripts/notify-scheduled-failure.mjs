// Scheduled-failure notifier — closes the "who watches the watcher" gap.
//
// GitHub only emails scheduled-workflow failures to whoever last touched the
// cron line (docs.github.com/actions notifications), so a scheduled workflow
// can fail silently for days — observed when ci-watchdog died on a top-level
// `return` in its stdin script and errored every 20 min unnoticed.
//
// This script runs on every `workflow_run` completion where the triggering
// run was a `schedule` event:
//   - conclusion=failure → open a dedup issue (title marker + workflow name),
//     or comment "still failing" on the existing one
//   - conclusion=success → auto-close that issue if open (self-healing)
//
// Env: GH_TOKEN (gh api auth), GH_REPO, RUN_NAME, RUN_URL, RUN_CONCLUSION.
// Deliberately shells out to `gh api` — same pattern as ci-watchdog.yml.

import { execSync } from "node:child_process";

const repo = process.env.GH_REPO;
const name = process.env.RUN_NAME;
const url = process.env.RUN_URL;
const conclusion = process.env.RUN_CONCLUSION;
const MARKER = "[scheduled-failure]";

const api = (p) => JSON.parse(execSync(`gh api "${p}"`, { encoding: "utf8" }));

// Never alert on ourselves — a notifier failure would spam issues.
if (name === "Scheduled Failure Notifier") {
  console.log("self-run — nothing to do");
  process.exit(0);
}

const title = `${MARKER} scheduled workflow "${name}" failing`;
const issues = api(`repos/${repo}/issues?state=open&per_page=100`);
const existing = issues.find((i) => i.title === title && !i.pull_request);

if (conclusion === "success") {
  if (!existing) {
    console.log(`"${name}" green — no open tracker, nothing to do`);
    process.exit(0);
  }
  execSync(
    `gh api "repos/${repo}/issues/${existing.number}/comments" -X POST -f "body=${MARKER} green again — auto-closing. Last green run: ${url}"`,
  );
  execSync(
    `gh api "repos/${repo}/issues/${existing.number}" -X PATCH -f "state=closed"`,
  );
  console.log(`closed tracker #${existing.number}`);
  process.exit(0);
}

if (conclusion !== "failure") {
  console.log(`"${name}" concluded ${conclusion} — not a failure, skipping`);
  process.exit(0);
}

if (existing) {
  execSync(
    `gh api "repos/${repo}/issues/${existing.number}/comments" -X POST -f "body=${MARKER} still failing: ${url}"`,
  );
  console.log(`commented on existing tracker #${existing.number}`);
} else {
  const body = [
    `The scheduled run of **${name}** failed.`,
    "",
    `- Run: ${url}`,
    "",
    "Auto-managed by the scheduled-failure notifier: it tracks consecutive",
    "failures of this one workflow and auto-closes when a scheduled run goes",
    "green again. Investigate the run; do not edit this issue title (it is the",
    "dedup key).",
  ].join("\n");
  execSync(
    `gh api "repos/${repo}/issues" -X POST -f "title=${title}" -f "body=${body}"`,
  );
  console.log(`opened tracker for "${name}"`);
}
