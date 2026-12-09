import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BidaiConfig } from './types.js';

export const TOKEN_COOKIE_NAME = 'bidai-token';

export function getConfigDir(): string {
  return process.env.BIDAI_CONFIG_DIR || path.join(os.homedir(), '.config', 'bidai-cli');
}

export function getConfigFile(): string {
  return path.join(getConfigDir(), 'config.json');
}

export function loadConfig(): BidaiConfig {
  const file = getConfigFile();
  if (!fs.existsSync(file)) return {};
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      token: typeof parsed.token === 'string' ? parsed.token : undefined,
      phone: typeof parsed.phone === 'string' ? parsed.phone : undefined,
      savedAt: typeof parsed.savedAt === 'number'
        ? parsed.savedAt
        : typeof parsed.saved_at === 'number'
          ? parsed.saved_at
          : undefined,
    };
  } catch {
    return {};
  }
}

export function saveConfig(cfg: BidaiConfig): void {
  const dir = getConfigDir();
  const file = getConfigFile();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(cfg, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
}

export function resolveToken(explicitToken?: string): string | undefined {
  return explicitToken || process.env.BIDAI_TOKEN || loadConfig().token;
}

export function extractTokenFromInput(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(new RegExp(`${TOKEN_COOKIE_NAME}=([^;\\s]+)`));
  return match ? match[1] : trimmed;
}

export function maskToken(token?: string): string {
  if (!token) return '(未登录)';
  if (token.length <= 12) return `${token.slice(0, 3)}…(len=${token.length})`;
  return `${token.slice(0, 6)}…${token.slice(-4)}(len=${token.length})`;
}
