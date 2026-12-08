// Called by .github/workflows/unlock.yml after a PR is merged.
// Reads every issue, works out which locked stages now have all prerequisites
// merged (closed), and relabels them `available`. Prerequisites live in each
// issue body as <!-- requires: KEY,KEY --> (written by scripts/create_issues.py).
// An optional <!-- requires-min: N --> unlocks once N of them are merged (project tasks use 80%).
import { execFileSync } from 'node:child_process';

// Stage keys look like MEM-03-2; project tasks like MEM-SEC or NET-E2E.
const KEY_RE = /^\[([A-Z]+-(?:\d{2}-[1-9]|[A-Z][A-Z0-9]+))\]/;
// Stages that make a module complete; stage 5 (Stretch) is optional.
const REQUIRED = [1, 2, 3, 4];
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });
const keyOf = (title) => (title.match(KEY_RE) || [])[1];

const { PR_TITLE = '', PR_NUMBER, MERGED_BY = '', MERGER = '' } = process.env;
const mergedKey = keyOf(PR_TITLE);
if (!mergedKey) {
  console.log(`PR title "${PR_TITLE}" has no stage key; nothing to unlock.`);
  process.exit(0);
}
if (MERGER && MERGED_BY && MERGED_BY !== MERGER) {
  console.log(`Merged by ${MERGED_BY}, not ${MERGER}: merge guard handles this; no unlock.`);
  process.exit(0);
}

const issues = JSON.parse(gh(['issue', 'list', '--state', 'all', '--limit', '1000',
  '--json', 'number,title,state,labels,body']));
const done = new Set([mergedKey]);
for (const i of issues) {
  const k = keyOf(i.title);
  if (k && i.state === 'CLOSED') done.add(k);
}

const unlocked = [];
for (const i of issues) {
  const labels = i.labels.map((l) => l.name);
  if (i.state !== 'OPEN' || !labels.includes('locked') || done.has(keyOf(i.title))) continue;
  const m = (i.body || '').match(/<!--\s*requires:\s*([^>]*?)\s*-->/);
  const reqs = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
  const min = Number(((i.body || '').match(/<!--\s*requires-min:\s*(\d+)\s*-->/) || [])[1] || reqs.length);
  const merged = reqs.filter((r) => done.has(r)).length;
  if (merged >= min) {
    gh(['issue', 'edit', String(i.number), '--remove-label', 'locked', '--add-label', 'available']);
    gh(['issue', 'comment', String(i.number), '--body', `Unlocked: ${merged} of ${reqs.length} prerequisite(s) merged. This is ready to take.`]);
    unlocked.push(keyOf(i.title));
  }
}

const stageMatch = mergedKey.match(/^([A-Z]+-\d{2})-(\d)$/);
const moduleKey = stageMatch ? stageMatch[1] : null;
// Announce completion only on the merge that completes it (not again when Stretch merges later).
const moduleDone = !!moduleKey && REQUIRED.includes(Number(stageMatch[2]))
  && REQUIRED.every((n) => done.has(`${moduleKey}-${n}`));
const lines = [];
if (unlocked.length) lines.push(`Unlocked: ${unlocked.join(', ')}`);
if (moduleDone) lines.push(`Module ${moduleKey} is complete: +20 bonus points, split between the builder and the tester in the module now.`);
if (lines.length && PR_NUMBER) gh(['pr', 'comment', PR_NUMBER, '--body', lines.join('\n\n')]);
console.log(lines.join('\n') || 'Nothing new to unlock.');
