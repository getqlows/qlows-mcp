/**
 * Configuration resolution + on-disk persistence.
 *
 * The connector needs two things: a qlows API token and a base URL.
 * Resolution order (highest priority first):
 *   1. explicit argument (e.g. `--token` on the CLI)
 *   2. environment variable (QLOWS_TOKEN / QLOWS_BASE_URL)
 *   3. ~/.qlows/config.json (written by `qlows-mcp login`)
 *
 * The token is a secret — the on-disk file is written with 0600 perms.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_BASE_URL = "https://app.qlows.com";

export interface QlowsConfig {
  token: string;
  baseUrl: string;
}

interface StoredConfig {
  token?: string;
  baseUrl?: string;
}

function configDir(): string {
  return join(homedir(), ".qlows");
}

export function configPath(): string {
  return join(configDir(), "config.json");
}

function readStored(): StoredConfig {
  try {
    const raw = readFileSync(configPath(), "utf8");
    return JSON.parse(raw) as StoredConfig;
  } catch {
    return {};
  }
}

/** Persist token + baseUrl to ~/.qlows/config.json with 0600 perms. */
export function writeStored(cfg: StoredConfig): void {
  const dir = configDir();
  mkdirSync(dir, { recursive: true });
  const path = configPath();
  writeFileSync(path, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  // writeFileSync's mode only applies on create — chmod to be sure on overwrite.
  chmodSync(path, 0o600);
}

/**
 * Resolve config WITHOUT throwing. `token` is `null` when none is configured.
 *
 * The server uses this so it can boot token-less: an MCP client (or an
 * automated registry validator like LobeHub) can complete the `initialize`
 * handshake and see an empty catalog instead of the process crashing. The
 * user gets a clear "run `qlows-mcp login`" hint the moment they call a tool.
 */
export function resolveConfigOptional(opts?: {
  token?: string;
  baseUrl?: string;
}): { token: string | null; baseUrl: string } {
  const stored = readStored();
  const token = opts?.token ?? process.env.QLOWS_TOKEN ?? stored.token ?? "";
  const baseUrl = normalizeBaseUrl(
    opts?.baseUrl ??
      process.env.QLOWS_BASE_URL ??
      stored.baseUrl ??
      DEFAULT_BASE_URL,
  );
  return { token: token || null, baseUrl };
}

/**
 * Resolve the effective config. Throws a friendly error if no token is found
 * anywhere — used by CLI commands (e.g. `test`) that cannot do anything
 * useful without a token. The server uses `resolveConfigOptional` instead.
 */
export function resolveConfig(opts?: {
  token?: string;
  baseUrl?: string;
}): QlowsConfig {
  const { token, baseUrl } = resolveConfigOptional(opts);
  if (!token) {
    throw new Error(
      "No qlows token found. Run `qlows-mcp login`, or set the QLOWS_TOKEN " +
        "environment variable.",
    );
  }
  return { token, baseUrl };
}

/** Strip a trailing slash so we can safely append paths. */
export function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/** The full JSON-RPC endpoint for a given token. */
export function rpcEndpoint(baseUrl: string, token: string): string {
  return `${normalizeBaseUrl(baseUrl)}/api/mcp/${encodeURIComponent(token)}/rpc`;
}
