/**
 * Thin JSON-RPC client for the remote qlows MCP endpoint.
 *
 * The remote server (app.qlows.com/api/mcp/<token>/rpc) already speaks
 * full MCP over streamable-HTTP. This connector does NOT re-implement any
 * tool logic — it forwards JSON-RPC messages verbatim and relays responses.
 *
 * Token travels in the URL path (the remote's chosen auth scheme), so the
 * whole endpoint string is secret. We never log it.
 */
import { rpcEndpoint } from "./config.js";

export interface RemoteClient {
  /** Forward a single JSON-RPC message and return the parsed response. */
  forward(message: unknown): Promise<unknown>;
  /** Convenience: call a method and return the `result` (throws on error). */
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
}

export class RemoteError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: number,
  ) {
    super(message);
    this.name = "RemoteError";
  }
}

/** Map known remote error payloads to actionable, human-readable hints. */
export function explainRemoteError(err: unknown): string {
  if (err instanceof RemoteError) {
    if (err.status === 401)
      return "Token missing, invalid, or expired — run `qlows-mcp login` to set a fresh token.";
    if (err.status === 429)
      return "Rate limit exceeded (60 requests/min per token). Wait a moment and retry.";
    if (err.status === 413)
      return "Request too large — the qlows MCP caps body size and batch length.";
    if (err.code === -32002) return "Insufficient scope for this tool — mint a token with the required scope.";
    return err.message;
  }
  if (err instanceof Error) {
    if (err.message.includes("fetch") || (err as { cause?: unknown }).cause)
      return `Could not reach the qlows server. Check your connection and QLOWS_BASE_URL. (${err.message})`;
    return err.message;
  }
  return String(err);
}

export function createRemoteClient(
  baseUrl: string,
  token: string,
): RemoteClient {
  const endpoint = rpcEndpoint(baseUrl, token);

  async function forward(message: unknown): Promise<unknown> {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(message),
    });

    // 202 = notification accepted, no body.
    if (res.status === 202) return null;

    if (!res.ok && res.status !== 200) {
      // The remote returns JSON-RPC error envelopes with HTTP 200 for
      // in-protocol errors; non-200 means a transport-level failure.
      let detail = res.statusText;
      try {
        const body = await res.json();
        detail = JSON.stringify(body);
      } catch {
        /* keep statusText */
      }
      throw new RemoteError(
        `qlows server responded ${res.status}: ${detail}`,
        res.status,
      );
    }

    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text);
  }

  async function call<T = unknown>(method: string, params?: unknown): Promise<T> {
    const response = (await forward({
      jsonrpc: "2.0",
      id: 1,
      method,
      ...(params !== undefined ? { params } : {}),
    })) as
      | { result?: T; error?: { code: number; message: string } }
      | null;

    if (!response) throw new RemoteError("Empty response from qlows server");
    if (response.error)
      throw new RemoteError(
        response.error.message,
        undefined,
        response.error.code,
      );
    return response.result as T;
  }

  return { forward, call };
}
