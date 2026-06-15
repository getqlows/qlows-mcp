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
import { resolveConfig } from "./config.js";
import { createRemoteClient, explainRemoteError } from "./remote.js";

interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: unknown;
}

function isRequest(msg: JsonRpcMessage): boolean {
  return msg.id !== undefined && msg.id !== null && typeof msg.method === "string";
}

export async function runServer(opts?: {
  token?: string;
  baseUrl?: string;
}): Promise<void> {
  const { token, baseUrl } = resolveConfig(opts);
  const remote = createRemoteClient(baseUrl, token);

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
    `[qlows-mcp] connected to ${baseUrl} — proxying MCP over stdio.`,
  );

  // Keep the process alive until stdin closes (client disconnects).
  await new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
  });
}
