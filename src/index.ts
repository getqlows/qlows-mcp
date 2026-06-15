#!/usr/bin/env node
/**
 * Binary entry point.
 *
 * Dispatch rule: if the first arg is a known CLI subcommand, run the CLI.
 * Otherwise (no args — how Claude Desktop / Cursor launch us via
 * `npx -y qlows-mcp`) run the MCP server over stdio.
 *
 * `--token` / `--base-url` flags are accepted in server mode for ad-hoc use.
 */
import { runServer } from "./server.js";
import { CLI_COMMANDS, runCli } from "./cli.js";

function getFlag(argv: string[], name: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = argv.indexOf(`--${name}`);
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv[0] && CLI_COMMANDS.has(argv[0])) {
    await runCli(argv);
    return;
  }

  await runServer({
    token: getFlag(argv, "token"),
    baseUrl: getFlag(argv, "base-url"),
  });
}

main().catch((err) => {
  console.error(`[qlows-mcp] fatal: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
