#!/usr/bin/env node
// guard.mjs: PostToolUse hook (Edit|Write|MultiEdit) and repo scanner.
//
// Hook mode (default): reads the hook JSON from stdin and checks the edited file.
//   Exit 2 + message on stderr when it finds a problem (Claude sees the message and must fix it).
// Scan mode: `node .claude/hooks/guard.mjs --scan` checks every tracked/untracked (non-ignored) file.
//   Exit 1 on findings. Used by scripts/check.*
//
// Checks:
//   1. Secrets (API keys, tokens, private keys, JWTs, DB URLs with real passwords)   - everywhere
//   2. Overclaiming words (unbreakable, military-grade, 100% secure, ...)              - everywhere except skipped dirs
//   3. frontend/src only: raw colours, default Tailwind palette classes, gradients, slop copy, emoji
// Skipped entirely: docs/, .claude/, node_modules/, .next/, lockfiles, binary files.
// A line containing "guard:allow" is exempt from checks 2 and 3 (never from secrets).
// The hook never crashes the session: on its own errors it exits 0.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd();

const SKIP_DIRS = ['docs/', '.claude/', 'node_modules/', '.next/', '.git/', 'dist/', 'build/', 'coverage/'];
const SKIP_FILES = [/package-lock\.json$/, /pnpm-lock\.yaml$/, /yarn\.lock$/];
const TEXT_EXT = /\.(m?[jt]sx?|cjs|json|md|mdx|css|scss|sql|ya?ml|toml|txt|html|ps1|sh|env|example|ini|cfg)$/i;
const TOKENS_FILE = 'frontend/src/styles/tokens.css';

const SECRET_PATTERNS = [
  [/sk-ant-[A-Za-z0-9_\-]{20,}/, 'Anthropic API key'],
  [/\bsk-[A-Za-z0-9]{32,}\b/, 'OpenAI-style API key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'GitHub token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bAIza[0-9A-Za-z\-_]{35}\b/, 'Google API key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'JWT token'],
  [/(?:api[_-]?key|secret|token|passwd|password)["']?\s*[:=]\s*["'][^"'\s<>${}]{16,}["']/i, 'hard-coded credential'],
];
const DB_URL = /postgres(?:ql)?:\/\/[^:\s/]+:([^@\s]+)@/i;
const PLACEHOLDER = /^(<[^>]*>|\$\{[^}]*\}|\$[A-Z_]+|\*+|x+|password|changeme|PASSWORD)$/i;

const OVERCLAIM = /\bunbreakable\b|military[- ]grade|100\s?%\s?secure|hack[- ]?proof|bank[- ]grade|\bimpenetrable\b|unhackable/i;

const FE_RAW_COLOR = /(^|[^\w&])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/;
const FE_TW_PALETTE = /\b(?:bg|text|border|from|via|to|ring|fill|stroke|outline|decoration|divide|shadow|accent|caret|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;
const FE_GRADIENT = /\bbg-(?:gradient|linear|radial|conic)-|linear-gradient\(|radial-gradient\(|conic-gradient\(/;
const FE_SLOP = /\b(supercharg\w*|seamless(?:ly)?|unleash\w*|elevate[sd]?|revolutioni[sz]\w*|game[- ]chang\w*|cutting[- ]edge|next[- ]gen\w*|effortless(?:ly)?|ai[- ]powered|empower\w*|harness the power)\b/i;
const FE_EMOJI = /[\u{1F300}-\u{1FAFF}\u{2728}\u{2B50}\u{1F680}]/u;

const rel = (p) => path.relative(ROOT, path.resolve(ROOT, p)).split(path.sep).join('/');

function shouldSkip(r) {
  if (!r || r.startsWith('..')) return true;
  if (SKIP_DIRS.some((d) => r.startsWith(d) || r.includes('/' + d))) return true;
  if (SKIP_FILES.some((re) => re.test(r))) return true;
  const base = path.basename(r);
  if (!TEXT_EXT.test(r) && !base.startsWith('.env') && base !== 'Dockerfile') return true;
  return false;
}

function checkFile(r) {
  const abs = path.resolve(ROOT, r);
  if (!existsSync(abs) || !statSync(abs).isFile() || statSync(abs).size > 2_000_000) return [];
  const text = readFileSync(abs, 'utf8');
  const lines = text.split(/\r?\n/);
  const out = [];
  const isFE = r.startsWith('frontend/src/') && /\.(m?[jt]sx?|css|mdx?)$/.test(r);
  const isTokens = r === TOKENS_FILE;
  const isCss = /\.css$/.test(r);

  lines.forEach((line, i) => {
    const n = i + 1;
    for (const [re, label] of SECRET_PATTERNS) if (re.test(line)) out.push(`${r}:${n} possible ${label}. Move it to secrets/.env and read it from process.env.`);
    const m = line.match(DB_URL);
    if (m && !PLACEHOLDER.test(m[1])) out.push(`${r}:${n} database URL with a password. Use DATABASE_URL from secrets/.env.`);

    if (line.includes('guard:allow')) return;
    if (OVERCLAIM.test(line)) out.push(`${r}:${n} overclaiming wording ("${line.match(OVERCLAIM)[0]}"). Describe the actual control instead.`);

    if (isFE && !isTokens) {
      if (FE_RAW_COLOR.test(line)) out.push(`${r}:${n} raw colour value. Use a design token (e.g. bg-paper, text-ink, var(--chart-1)). See .claude/skills/opdesk-design.`);
      if (FE_TW_PALETTE.test(line)) out.push(`${r}:${n} default Tailwind palette class ("${line.match(FE_TW_PALETTE)[0]}"). Use OPDesk tokens only.`);
      if (FE_GRADIENT.test(line)) out.push(`${r}:${n} gradient. OPDesk uses flat surfaces and 1px rules, no gradients.`);
      if (!isCss && FE_SLOP.test(line)) out.push(`${r}:${n} generic marketing wording ("${line.match(FE_SLOP)[0]}"). Write plain clinic language.`);
      if (!isCss && FE_EMOJI.test(line)) out.push(`${r}:${n} emoji in UI. Use a Phosphor icon or plain text.`);
    }
  });
  return out;
}

function readStdin() {
  try { return readFileSync(0, 'utf8'); } catch { return ''; }
}

function hookMode() {
  let data = {};
  try { data = JSON.parse(readStdin() || '{}'); } catch { process.exit(0); }
  const fp = data?.tool_input?.file_path || data?.tool_input?.path;
  if (!fp) process.exit(0);
  const r = rel(fp);
  if (shouldSkip(r)) process.exit(0);
  const problems = checkFile(r);
  if (problems.length) {
    process.stderr.write(`guard.mjs blocked this edit. Fix these before continuing:\n- ${problems.slice(0, 20).join('\n- ')}\n`);
    process.exit(2);
  }
  process.exit(0);
}

function scanMode() {
  let files = [];
  try {
    const out = execSync('git ls-files -z --cached --others --exclude-standard', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    files = out.split('\0').filter(Boolean);
  } catch {
    console.error('guard --scan: git not available; skipping scan.');
    process.exit(0);
  }
  const problems = files.map(rel).filter((r) => !shouldSkip(r)).flatMap(checkFile);
  if (problems.length) {
    console.error(`guard --scan found ${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`guard --scan: ${files.length} files checked, no problems.`);
  process.exit(0);
}

try {
  if (process.argv.includes('--scan')) scanMode();
  else hookMode();
} catch (e) {
  // Never break the session because of the hook itself.
  if (process.argv.includes('--scan')) { console.error('guard --scan error:', e.message); process.exit(1); }
  process.exit(0);
}
