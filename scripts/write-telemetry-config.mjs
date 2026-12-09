import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(rootDir, 'electron', 'telemetry.config.json');

// Lightweight .env fallback for local builds (CI passes POSTHOG_KEY/POSTHOG_HOST via Secrets)
function loadDotEnvIfPresent() {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return {};
  const result = {};
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    result[key] = val;
  }
  return result;
}

const dotEnv = loadDotEnvIfPresent();
const apiKey = String(
  process.env.POSTHOG_KEY ||
    process.env.VITE_POSTHOG_KEY ||
    dotEnv.POSTHOG_KEY ||
    dotEnv.VITE_POSTHOG_KEY ||
    ''
).trim();
const host = String(
  process.env.POSTHOG_HOST ||
    process.env.VITE_POSTHOG_HOST ||
    dotEnv.POSTHOG_HOST ||
    dotEnv.VITE_POSTHOG_HOST ||
    'https://us.i.posthog.com'
)
  .trim()
  .replace(/\/+$/, '');

fs.writeFileSync(
  outFile,
  JSON.stringify({ apiKey, host: host || 'https://us.i.posthog.com' }, null, 2) + '\n',
  'utf-8'
);

console.log(
  apiKey
    ? `[telemetry] PostHog configured (${host || 'https://us.i.posthog.com'}) -> electron/telemetry.config.json`
    : '[telemetry] POSTHOG_KEY not set — writing empty electron/telemetry.config.json (telemetry inactive)'
);
