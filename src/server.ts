/**
 * The connector itself — a local stdio MCP server that transparently
 * proxies every JSON-RPC message to the remote qlows endpoint.
 *
 * We deliberately operate at the raw-message level (StdioServerTransport
 * directly, not the high-level `Server`) so the proxy is fully generic:
 * any tool/resource/method the remote supports — including ones added
 * after this package is published — flows through untouched. The only
 * value we add on the way past is annotation enrichment of `tools/list`
 * (see ./annotations.ts).
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { enrichToolsListResult } from "./annotations.js";
import { resolveConfigOptional } from "./config.js";
import { createRemoteClient, explainRemoteError } from "./remote.js";

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

/** MCP protocol version this connector negotiates in token-less mode. */
const MCP_PROTOCOL_VERSION = "2025-03-26";
/** Bump alongside package.json on release (used only in the local handshake). */
const CONNECTOR_VERSION = "0.1.1";

function isRequest(msg: JsonRpcMessage): boolean {
  return msg.id !== undefined && msg.id !== null && typeof msg.method === "string";
}

/**
 * Local response for token-less mode. Lets an MCP client (or a registry
 * validator like LobeHub) complete the `initialize` handshake and see empty
 * catalogs instead of the process crashing. Anything that would actually
 * touch qlows returns a clean, guiding JSON-RPC error rather than a 401.
 */
const NO_TOKEN_HINT =
  "No qlows token configured. Run `qlows-mcp login` (or set QLOWS_TOKEN), then restart your MCP client.";

function tokenlessResponse(msg: JsonRpcMessage): JsonRpcMessage | null {
  // Notifications (no id) never get a response.
  if (!isRequest(msg)) return null;
  const id = msg.id ?? null;
  const ok = (result: unknown): JsonRpcMessage => ({ jsonrpc: "2.0", id, result });

  switch (msg.method) {
    case "initialize":
      return ok({
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: "qlows", version: CONNECTOR_VERSION },
        instructions: NO_TOKEN_HINT,
      });
    case "ping":
      return ok({});
    // Empty catalogs so client UIs render cleanly instead of erroring.
    case "tools/list":
      return ok({ tools: [] });
    case "prompts/list":
      return ok({ prompts: [] });
    case "resources/list":
      return ok({ resources: [] });
    case "resources/templates/list":
      return ok({ resourceTemplates: [] });
    default:
      // -32001 (Unauthorized) — the user just needs to add a token.
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32001, message: NO_TOKEN_HINT },
      };
  }
}

export async function runServer(opts?: {
  token?: string;
  baseUrl?: string;
}): Promise<void> {
  const { token, baseUrl } = resolveConfigOptional(opts);
  const remote = token ? createRemoteClient(baseUrl, token) : null;

  const transport = new StdioServerTransport();

  transport.onmessage = (raw: unknown) => {
    const msg = raw as JsonRpcMessage;
    void handleMessage(msg);
  };

  transport.onerror = (err: Error) => {
    // stderr only — stdout is the JSON-RPC channel and must stay clean.
    console.error("[qlows-mcp] transport error:", err.message);
  };

  async function handleMessage(msg: JsonRpcMessage): Promise<void> {
    // Token-less mode: answer the handshake locally, guide everything else.
    if (!remote) {
      const response = tokenlessResponse(msg);
      if (response !== null) await transport.send(response as never);
      return;
    }

    const request = isRequest(msg);
    try {
      const response = (await remote.forward(msg)) as JsonRpcMessage | null;

      // Notifications (no id) get no response from the remote (202). Nothing
      // to relay back to the client.
      if (response === null) return;

      // Enrich tools/list so downstream clients see titles + readOnlyHint.
      if (msg.method === "tools/list" && response.result) {
        response.result = enrichToolsListResult(response.result);
      }

      await transport.send(response as never);
    } catch (err) {
      const hint = explainRemoteError(err);
      console.error(`[qlows-mcp] ${msg.method ?? "?"} failed: ${hint}`);
      // Only requests expect a response envelope; notifications don't.
      if (request) {
        await transport.send({
          jsonrpc: "2.0",
          id: msg.id ?? null,
          error: { code: -32603, message: hint },
        } as never);
      }
    }
  }

  await transport.start();
  console.error(
    remote
      ? `[qlows-mcp] connected to ${baseUrl} — proxying MCP over stdio.`
      : `[qlows-mcp] no token set — running in limited mode. ${NO_TOKEN_HINT}`,
  );

  // Keep the process alive until stdin closes (client disconnects).
  await new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
  });
}
