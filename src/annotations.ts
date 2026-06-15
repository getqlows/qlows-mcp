/**
 * Client-side annotation fallback.
 *
 * The Anthropic Connector Directory requires every tool to carry a
 * human-readable `title` and a safety annotation (`readOnlyHint` /
 * `destructiveHint`). The qlows MCP is entirely read-only today, but its
 * tool definitions don't yet emit these fields. Rather than block on a
 * backend change, this connector enriches the `tools/list` response on the
 * way through: any tool missing the fields gets `readOnlyHint: true` and a
 * humanized title derived from its name.
 *
 * If/when the remote starts sending its own annotations, those win — we
 * never overwrite an existing value.
 */

interface ToolDefinition {
  name: string;
  title?: string;
  description?: string;
  annotations?: Record<string, unknown>;
  [key: string]: unknown;
}

/** "get_deal_snapshot" -> "Get Deal Snapshot" */
function humanizeName(name: string): string {
  return name
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function enrichTool(tool: ToolDefinition): ToolDefinition {
  const annotations = { ...(tool.annotations ?? {}) };
  if (annotations.readOnlyHint === undefined) annotations.readOnlyHint = true;
  if (annotations.title === undefined && tool.title === undefined) {
    annotations.title = humanizeName(tool.name);
  }
  return {
    ...tool,
    title: tool.title ?? humanizeName(tool.name),
    annotations,
  };
}

/**
 * Enrich a `tools/list` result in place-safe fashion. Tolerant of unexpected
 * shapes — if `result.tools` isn't an array, returns the input untouched.
 */
export function enrichToolsListResult(result: unknown): unknown {
  if (
    result &&
    typeof result === "object" &&
    Array.isArray((result as { tools?: unknown }).tools)
  ) {
    const r = result as { tools: ToolDefinition[] };
    return { ...r, tools: r.tools.map(enrichTool) };
  }
  return result;
}
