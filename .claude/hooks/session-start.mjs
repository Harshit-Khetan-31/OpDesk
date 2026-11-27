#!/usr/bin/env node
// session-start.mjs: SessionStart hook.
// Prints plan/PROGRESS.md, plan/LESSONS.md, the branch, the last 5 commits and git status
// so every session starts with the real state of the project. Output is capped at 9,000 characters.
// Never fails: on any error it prints what it can and exits 0.

import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const LIMIT = 9000;

const read = (p, max) => {
  const abs = path.join(ROOT, p);
  if (!existsSync(abs)) return `(missing: ${p})`;
  const t = readFileSync(abs, 'utf8').trim();
  return t.length > max ? t.slice(0, max) + `\n…(truncated, open ${p} for the rest)` : t;
};
const git = (cmd) => {
  try { return execSync(`git ${cmd}`, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return '(git unavailable)'; }
};

try {
  const status = git('status --short');
  const parts = [
    '=== OPDesk session start ===',
    'Rules: CLAUDE.md. One task id at a time. Contract first. Finish with /checkpoint.',
    '',
    `Branch: ${git('branch --show-current') || '(none)'}`,
    'Last commits:',
    git('log --oneline -5') || '(no commits yet)',
    '',
    'Uncommitted changes:',
    status ? status.split('\n').slice(0, 30).join('\n') + (status.split('\n').length > 30 ? '\n…' : '') : '(clean)',
    '',
    '--- plan/PROGRESS.md ---',
    read('plan/PROGRESS.md', 4500),
    '',
    '--- plan/LESSONS.md ---',
    read('plan/LESSONS.md', 2500),
  ];
  let out = parts.join('\n');
  if (out.length > LIMIT) out = out.slice(0, LIMIT - 40) + '\n…(session summary truncated)';
  process.stdout.write(out + '\n');
} catch (e) {
  process.stdout.write(`session-start hook could not build the summary (${e.message}). Read plan/PROGRESS.md manually.\n`);
}
process.exit(0);
