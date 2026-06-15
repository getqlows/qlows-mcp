/**
 * CLI surface for qlows-mcp.
 *
 *   qlows-mcp login    Browser handoff: sign in on qlows, paste a token, store it.
 *   qlows-mcp test     Verify the stored/env token by listing tools.
 *   qlows-mcp config   Print config path + client snippets to paste.
 *   qlows-mcp help     Usage.
 *
 * With no subcommand the binary runs the MCP server (see index.ts) — that's
 * how Claude Desktop / Cursor launch it via `npx -y qlows-mcp`.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import {
  DEFAULT_BASE_URL,
  configPath,
  normalizeBaseUrl,
  resolveConfig,
  writeStored,
} from "./config.js";
import { createRemoteClient, explainRemoteError } from "./remote.js";

function baseUrlFromEnv(): string {
  return normalizeBaseUrl(process.env.QLOWS_BASE_URL ?? DEFAULT_BASE_URL);
}

/** Open a URL in the user's default browser (best-effort, cross-platform). */
function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => {
      /* fall through to the printed URL */
    });
    child.unref();
  } catch {
    /* user can open the printed URL manually */
  }
}

function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** List tool names for a token (used by login validation + `test`). */
async function listToolNames(baseUrl: string, token: string): Promise<string[]> {
  const remote = createRemoteClient(baseUrl, token);
  const result = await remote.call<{ tools: { name: string }[] }>("tools/list");
  return (result.tools ?? []).map((t) => t.name);
}

async function cmdLogin(): Promise<void> {
  const baseUrl = baseUrlFromEnv();
  const mcpUrl = `${baseUrl}/mcp`;

  console.error("\nqlows MCP — connect your account\n");
  console.error("1. Opening the qlows MCP settings page in your browser:");
  console.error(`   ${mcpUrl}`);
  console.error("2. Sign in (or create a free account), then click");
  console.error('   "New token", give it a name, and copy the token.\n');
  openBrowser(mcpUrl);

  const token = await prompt("Paste your qlows token here: ");
  if (!token) {
    console.error("\nNo token entered. Nothing saved.");
    process.exitCode = 1;
    return;
  }

  process.stderr.write("Validating token… ");
  try {
    const names = await listToolNames(baseUrl, token);
    console.error(`ok — ${names.length} tools available.`);
  } catch (err) {
    console.error("failed.");
    console.error(`\n${explainRemoteError(err)}`);
    process.exitCode = 1;
    return;
  }

  writeStored({ token, baseUrl });
  console.error(`\nSaved to ${configPath()} (readable only by you).`);
  console.error("You're connected. Next: `qlows-mcp config` for client setup.\n");
}

async function cmdTest(): Promise<void> {
  let cfg;
  try {
    cfg = resolveConfig();
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
    return;
  }
  try {
    const names = await listToolNames(cfg.baseUrl, cfg.token);
    console.error(`Connected to ${cfg.baseUrl}. ${names.length} tools:`);
    for (const n of names) console.error(`  • ${n}`);
  } catch (err) {
    console.error(`Connection failed: ${explainRemoteError(err)}`);
    process.exitCode = 1;
  }
}

function cmdConfig(): void {
  const path = configPath();
  console.error(`Config file: ${path}\n`);
  console.error(
    "Add qlows to your MCP client. Replace <YOUR_TOKEN> if you skip `login`.\n",
  );
  console.error("Claude Desktop / Cursor / Cline (claude_desktop_config.json):");
  console.error(
    JSON.stringify(
      {
        mcpServers: {
          qlows: {
            command: "npx",
            args: ["-y", "@qlows/mcp"],
            env: { QLOWS_TOKEN: "<YOUR_TOKEN>" },
          },
        },
      },
      null,
      2,
    ),
  );
  console.error(
    "\nIf you ran `qlows-mcp login`, you can omit the env block — the token is read from " +
      path +
      ".\n",
  );
}

function cmdHelp(): void {
  console.error(`qlows-mcp — local MCP connector for qlows

Usage:
  qlows-mcp            Run the MCP server over stdio (how MCP clients launch it)
  qlows-mcp login      Sign in via browser and store a token
  qlows-mcp test       List available tools to verify your token
  qlows-mcp config     Print config path + client setup snippet
  qlows-mcp help       Show this help

Environment:
  QLOWS_TOKEN          API token (overrides the stored one)
  QLOWS_BASE_URL       Defaults to ${DEFAULT_BASE_URL}
`);
}

export async function runCli(argv: string[]): Promise<void> {
  const cmd = argv[0];
  switch (cmd) {
    case "login":
      await cmdLogin();
      return;
    case "test":
      await cmdTest();
      return;
    case "config":
      cmdConfig();
      return;
    case "help":
    case "--help":
    case "-h":
      cmdHelp();
      return;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      cmdHelp();
      process.exitCode = 1;
  }
}

/** Subcommands the binary recognizes as CLI (everything else → run server). */
export const CLI_COMMANDS = new Set([
  "login",
  "test",
  "config",
  "help",
  "--help",
  "-h",
]);
