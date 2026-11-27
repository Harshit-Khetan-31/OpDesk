#!/usr/bin/env node
// plan-sync.mjs: Stop hook.
// If code changed (files outside plan/ and docs/) after plan/PROGRESS.md was last updated,
// block the stop once (exit 2) and ask Claude to update plan/PROGRESS.md and plan/TASKS.md.
// If stop_hook_active is true (we already asked once), allow the stop.
// Never fails: on its own errors it exits 0.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();

try {
  let input = {};
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { input = {}; }
  if (input.stop_hook_active === true) process.exit(0);

  const progress = path.join(ROOT, 'plan', 'PROGRESS.md');
  if (!existsSync(progress)) process.exit(0);
  const progressTime = statSync(progress).mtimeMs;

  let raw = '';
  try {
    raw = execSync('git status --porcelain -z -uall', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { process.exit(0); }

  // -z format: "XY path\0" (renames add an extra "\0origpath").
  const entries = raw.split('\0').filter(Boolean);
  const changed = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const code = e.slice(0, 2);
    const file = e.slice(3);
    if (code.includes('R') || code.includes('C')) i++; // skip original path of rename/copy
    const norm = file.split(path.sep).join('/');
    if (norm.startsWith('plan/') || norm.startsWith('docs/')) continue;
    const abs = path.join(ROOT, file);
    if (!existsSync(abs)) continue; // deleted file
    try { if (statSync(abs).mtimeMs > progressTime) changed.push(norm); } catch { /* ignore */ }
  }

  if (changed.length) {
    const list = changed.slice(0, 12).join(', ') + (changed.length > 12 ? ` …(+${changed.length - 12} more)` : '');
    process.stderr.write(
      `plan-sync: code changed after plan/PROGRESS.md was last updated (${list}).\n` +
      `Before stopping: update plan/PROGRESS.md (what changed, what works, what is next) and tick plan/TASKS.md if a task is finished. ` +
      `If the task is complete, run the /checkpoint steps instead.\n`
    );
    process.exit(2);
  }
  process.exit(0);
} catch {
  process.exit(0);
}
