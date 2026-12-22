#!/usr/bin/env node
// Product Ad Script & Shot List MCP server: stdio JSON-RPC wrapper over the
// benthepythondev/product-ad-script-shot-list-api Apify Actor. Zero runtime dependencies; Node 18+.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };
type ToolField = {
  type?: string;
  title?: string;
  description?: string;
  default?: Json;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
};
type ToolDef = {
  name: string;
  title?: string;
  description: string;
  annotations?: Record<string, boolean>;
  inputSchema: {
    type: string;
    properties?: Record<string, ToolField>;
    required?: string[];
    additionalProperties?: boolean;
  };
};
type Catalogue = {
  version: string;
  name: string;
  actor: Record<string, string>;
  sample: Record<string, string>;
  pricing: JsonObject;
  limits: {
    wrapper_calls_per_minute: number;
    upstream_timeout_seconds: number;
    run_memory_mbytes: number;
    note: string;
  };
  tools: ToolDef[];
};
type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type SleepFn = (ms: number) => Promise<void>;
type ApifyResult = {
  error?: "http" | "unexpected_response" | "timeout" | "no_row";
  status?: number;
  data?: Json;
  text?: string;
  run?: JsonObject;
  rows?: JsonObject[];
  summary?: JsonObject;
};

const VERSION = "1.0.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const NAME = "product-ad-script-shot-list-mcp";
const TOOL_NAME = "product_url_to_reel_kit";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.existsSync(path.join(HERE, "tools.json")) ? HERE : path.join(HERE, "..");
const CATALOGUE = JSON.parse(fs.readFileSync(path.join(ROOT, "tools.json"), "utf8")) as Catalogue;
const TOOLS = CATALOGUE.tools;
const BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
const PUBLIC_TOOLS = TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
  name,
  title,
  description,
  inputSchema,
  annotations,
}));
const APIFY_API = "https://api.apify.com/v2";
const ACTOR_SLUG = CATALOGUE.actor.apify_slug;
const USER_AGENT = `${NAME}/${VERSION}`;
const TERMINAL = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT", "TIMED_OUT"]);
const POLL_MS = 1500;
const LINK_KEYS = ["apify_url", "pricing_url", "hosted_mcp_url", "repo_url", "registry_url", "glama_url"];

const rateWindow: number[] = [];
const defaultFetch: FetchFn = (...args) => fetch(...args);
const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let testNow = () => Date.now();
let testFetch: FetchFn = defaultFetch;
let testSleep: SleepFn = defaultSleep;

export class ValidationError extends Error {}

export function setFetchForTests(fn?: FetchFn): void {
  testFetch = fn || defaultFetch;
}

export function setNowForTests(fn?: () => number): void {
  testNow = fn || (() => Date.now());
}

export function setSleepForTests(fn?: SleepFn): void {
  testSleep = fn || defaultSleep;
}

export function resetRateLimitForTests(): void {
  rateWindow.length = 0;
}

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function limits(): Record<string, Json> {
  return {
    wrapper_calls_per_minute: envNumber("REEL_KIT_MCP_RATE_LIMIT", CATALOGUE.limits.wrapper_calls_per_minute, 1, 600),
    upstream_timeout_seconds: envNumber("REEL_KIT_MCP_TIMEOUT", CATALOGUE.limits.upstream_timeout_seconds, 30, 240),
    run_memory_mbytes: CATALOGUE.limits.run_memory_mbytes,
    note: CATALOGUE.limits.note,
  };
}

export function logPath(): string {
  return process.env.REEL_KIT_MCP_LOG || path.join(os.homedir(), ".product-ad-script-shot-list-mcp", "calls.jsonl");
}

function logCall(entry: Record<string, unknown>): void {
  try {
    const target = logPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.appendFileSync(target, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Call logging is best effort and never fails a tool call.
  }
}

function links(): JsonObject {
  return Object.fromEntries(LINK_KEYS.map((key) => [key, CATALOGUE.actor[key] ?? null]));
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function objects(value: Json | undefined): JsonObject[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function pick(source: JsonObject, keys: string[]): JsonObject {
  return Object.fromEntries(keys.map((key) => [key, source[key] ?? null]));
}

function toolResult(data: unknown, isError = false): Record<string, unknown> {
  const result: Record<string, unknown> = {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    isError,
  };
  if (!isError && isObject(data)) result.structuredContent = data;
  return result;
}

export function validateArguments(tool: ToolDef, args: unknown): JsonObject {
  if (args === undefined || args === null) args = {};
  if (!isObject(args)) throw new ValidationError("arguments must be a JSON object.");
  const schema = tool.inputSchema;
  const props = schema.properties || {};
  if (schema.additionalProperties === false) {
    const unknown = Object.keys(args).filter((key) => !Object.hasOwn(props, key)).sort();
    if (unknown.length) {
      throw new ValidationError(`Unknown argument(s) for ${tool.name}: ${unknown.join(", ")}. Allowed: ${Object.keys(props).join(", ")}.`);
    }
  }
  for (const name of schema.required || []) {
    if (args[name] === undefined || args[name] === null || args[name] === "") {
      throw new ValidationError(`Missing required argument(s) for ${tool.name}: ${name}.`);
    }
  }
  const clean: JsonObject = {};
  for (const [name, value] of Object.entries(args)) {
    const field = props[name];
    if (!field || value === undefined) continue;
    const type = field.type;
    if (type === "string") {
      if (typeof value !== "string") throw new ValidationError(`${name} must be a string.`);
      let text = value;
      if (name === "tone") {
        text = text.trim();
        if (!text) throw new ValidationError("tone must not be blank.");
      }
      if (field.minLength !== undefined && text.length < field.minLength) {
        throw new ValidationError(`${name} must be at least ${field.minLength} characters.`);
      }
      if (field.maxLength !== undefined && text.length > field.maxLength) {
        throw new ValidationError(`${name} must be at most ${field.maxLength} characters.`);
      }
      if (field.pattern && !new RegExp(field.pattern).test(text)) {
        throw new ValidationError(`${name} must match ${field.pattern}.`);
      }
      if (name === "product_url") {
        let parsed: URL;
        try {
          parsed = new URL(text);
        } catch {
          throw new ValidationError("product_url must be a valid HTTP or HTTPS URL.");
        }
        if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
          throw new ValidationError("product_url must use http or https and include a hostname.");
        }
        if (parsed.username || parsed.password) {
          throw new ValidationError("product_url must be a public URL without embedded credentials.");
        }
      }
      clean[name] = text;
    } else if (type === "integer") {
      if (!Number.isInteger(value)) throw new ValidationError(`${name} must be an integer.`);
      clean[name] = value as number;
    } else if (type === "boolean") {
      if (typeof value !== "boolean") throw new ValidationError(`${name} must be true or false.`);
      clean[name] = value;
    } else if (type === "array") {
      if (!Array.isArray(value)) throw new ValidationError(`${name} must be an array.`);
      clean[name] = value;
    } else if (type === "object") {
      if (!isObject(value)) throw new ValidationError(`${name} must be an object.`);
      clean[name] = value;
    }
  }
  return clean;
}

export function buildPayload(args: JsonObject): { productUrl: string; tone: string } {
  return {
    productUrl: String(args.product_url),
    tone: typeof args.tone === "string" && args.tone ? args.tone : "direct-ugc",
  };
}

export function shapeKit(row: JsonObject, requestedUrl: string, run: JsonObject | null): JsonObject {
  const hooks = objects(row.hooks);
  const scenes = objects(row.scenes);
  const script = scenes.map((scene) => pick(scene, ["scene_number", "beat", "start_s", "end_s", "voiceover_line", "on_screen_text"]));
  const shotList = scenes.map((scene) => pick(scene, [
    "scene_number", "beat", "start_s", "end_s", "shot_direction", "on_screen_text",
    "video_prompt", "supporting_fact_id", "supporting_fact", "editable_fields",
  ]));
  const videoJobId = typeof row.video_job_id === "string" && row.video_job_id ? row.video_job_id : null;
  return {
    tool: TOOL_NAME,
    status: row.status ?? null,
    charged: row.charged ?? null,
    billed_event: row.billed_event ?? null,
    run_id: typeof run?.id === "string" ? run.id : null,
    run_status: typeof run?.status === "string" ? run.status : null,
    product: {
      url: row.product_url ?? requestedUrl,
      canonical_url: row.canonical_url ?? null,
      title: row.product_title ?? null,
      brand: row.brand ?? null,
      price: row.price ?? null,
      currency: row.currency ?? null,
    },
    tone_requested: row.tone_requested ?? null,
    tone_applied: row.tone_applied ?? null,
    target_duration_s: row.target_duration_s ?? null,
    hooks,
    script,
    shot_list: shotList,
    video_job_id: videoJobId,
    video_job_note: videoJobId ? "Returned by the upstream Actor row." : "The Actor returns a filming kit only and does not render video, so no video job is created.",
    facts: objects(row.extracted_facts),
    validation: row.validation ?? null,
    local_edit_guide: row.local_edit_guide ?? null,
    rejected_claims: row.rejected_claims ?? [],
    schema_version: row.schema_version ?? null,
    error_code: row.error_code ?? null,
    error_message: row.error_message ?? null,
    generated_at: row.generated_at ?? null,
    pricing: CATALOGUE.pricing,
    limits: limits(),
    links: links(),
    raw: row,
  };
}

function checkRateLimit(): number {
  const now = testNow();
  const windowMs = 60000;
  while (rateWindow.length && now - rateWindow[0] >= windowMs) rateWindow.shift();
  const limit = Number(limits().wrapper_calls_per_minute);
  if (rateWindow.length >= limit) {
    return Math.max(1, Math.ceil((windowMs - (now - rateWindow[0])) / 1000));
  }
  rateWindow.push(now);
  return 0;
}

async function fetchJson(url: string, options: RequestInit): Promise<{ status: number; data: Json; text: string }> {
  const response = await testFetch(url, options);
  const text = await response.text();
  let data: Json = null;
  try {
    data = JSON.parse(text) as Json;
  } catch {
    data = null;
  }
  return { status: response.status, data, text };
}

function errorDetail(data: Json, text: string): string | null {
  if (isObject(data)) {
    const error = data.error;
    if (isObject(error)) {
      if (typeof error.message === "string") return error.message;
      if (typeof error.type === "string") return error.type;
    }
    if (typeof data.message === "string") return data.message;
    if (typeof error === "string") return error;
  }
  return text ? text.slice(0, 300) : null;
}

async function callApify(token: string, payload: { productUrl: string; tone: string }, timeoutSeconds: number): Promise<ApifyResult> {
  const runParams = new URLSearchParams({
    token,
    memory: String(CATALOGUE.limits.run_memory_mbytes),
    timeout: String(Math.max(30, timeoutSeconds - 10)),
  });
  const start = await fetchJson(`${APIFY_API}/acts/${ACTOR_SLUG}/runs?${runParams}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutSeconds * 1000),
  });
  if (start.status < 200 || start.status >= 300) {
    return { error: "http", status: start.status, data: start.data, text: start.text };
  }
  if (!isObject(start.data) || !isObject(start.data.data) || typeof start.data.data.id !== "string") {
    return { error: "unexpected_response", status: start.status, data: start.data, text: start.text };
  }
  let run = start.data.data;
  const deadline = testNow() + timeoutSeconds * 1000;
  while (!TERMINAL.has(String(run.status || "")) && testNow() < deadline) {
    await testSleep(POLL_MS);
    const poll = await fetchJson(`${APIFY_API}/actor-runs/${String(run.id)}?token=${encodeURIComponent(token)}`, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
    if (poll.status === 200 && isObject(poll.data) && isObject(poll.data.data)) run = poll.data.data;
  }
  if (!TERMINAL.has(String(run.status || ""))) return { error: "timeout", run };
  const rows = await readRows(token, run);
  if (!rows.length) {
    const storeId = typeof run.defaultKeyValueStoreId === "string" ? run.defaultKeyValueStoreId : "";
    if (storeId) {
      const summary = await fetchJson(`${APIFY_API}/key-value-stores/${storeId}/records/RUN_SUMMARY?token=${encodeURIComponent(token)}`, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(30000),
      });
      if (summary.status === 200 && isObject(summary.data)) return { error: "no_row", run, summary: summary.data };
    }
    return { error: "no_row", run };
  }
  return { run, rows };
}

async function readRows(token: string, run: JsonObject): Promise<JsonObject[]> {
  const datasetId = typeof run.defaultDatasetId === "string" ? run.defaultDatasetId : "";
  const storeId = typeof run.defaultKeyValueStoreId === "string" ? run.defaultKeyValueStoreId : "";
  if (datasetId) {
    const items = await fetchJson(`${APIFY_API}/datasets/${datasetId}/items?clean=true&token=${encodeURIComponent(token)}`, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
    if (items.status === 200 && Array.isArray(items.data)) {
      const rows = items.data.filter(isObject);
      if (rows.length) return rows;
    }
  }
  if (storeId) {
    const errorRow = await fetchJson(`${APIFY_API}/key-value-stores/${storeId}/records/ERROR_REPORT?token=${encodeURIComponent(token)}`, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
    if (errorRow.status === 200 && isObject(errorRow.data)) return [errorRow.data];
  }
  return [];
}

export async function callTool(toolName: string, rawArgs: unknown): Promise<Record<string, unknown>> {
  const started = testNow();
  const tool = BY_NAME.get(toolName);
  if (!tool) {
    logCall({ ts: new Date().toISOString(), tool: toolName || "", ok: false, duration_ms: testNow() - started, error: "unknown_tool" });
    throw new ValidationError(`Unknown tool '${toolName}'. Allowed: ${[...BY_NAME.keys()].join(", ")}.`);
  }
  let args: JsonObject;
  try {
    args = validateArguments(tool, rawArgs);
  } catch (error) {
    logCall({ ts: new Date().toISOString(), tool: toolName, ok: false, duration_ms: testNow() - started, error: "invalid_arguments" });
    throw error;
  }
  const baseLog = { ts: new Date().toISOString(), tool: toolName };
  const token = (process.env.APIFY_TOKEN || "").trim();
  if (!token) {
    const result = toolResult({
      error: "APIFY_TOKEN is required for product_url_to_reel_kit. Create a token at https://console.apify.com/settings/integrations and set APIFY_TOKEN in the MCP server environment.",
      sample_output: `${CATALOGUE.actor.raw_url}/examples/sample-output.json`,
      links: links(),
      pricing: CATALOGUE.pricing,
      limits: limits(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: "no_api_key" });
    return result;
  }
  const retryAfter = checkRateLimit();
  if (retryAfter) {
    const result = toolResult({
      error: `Local rate limit reached: ${String(limits().wrapper_calls_per_minute)} paid calls per minute. Try again in ${retryAfter} seconds.`,
      retry_after_seconds: retryAfter,
      limits: limits(),
      links: links(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: "rate_limited" });
    return result;
  }
  const payload = buildPayload(args);
  const timeoutSeconds = Number(limits().upstream_timeout_seconds);
  let upstream: ApifyResult;
  try {
    upstream = await callApify(token, payload, timeoutSeconds);
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    const result = toolResult({
      error: timedOut ? `The upstream call did not finish within ${timeoutSeconds} seconds.` : "The upstream Apify request failed.",
      detail: error instanceof Error ? error.name : String(error).slice(0, 120),
      provider: "apify",
      retryable: true,
      links: links(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: timedOut ? "timeout" : "upstream_error" });
    return result;
  }
  if (upstream.error === "http") {
    const result = toolResult({
      error: "The Apify API returned an error status.",
      upstream_status: upstream.status ?? null,
      detail: errorDetail(upstream.data ?? null, upstream.text || ""),
      provider: "apify",
      links: links(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: `http_${String(upstream.status)}` });
    return result;
  }
  if (upstream.error === "unexpected_response") {
    const result = toolResult({
      error: "The Apify API did not return a run object with an id.",
      provider: "apify",
      links: links(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: "unexpected_response" });
    return result;
  }
  if (upstream.error === "timeout") {
    const result = toolResult({
      error: `The Actor run did not finish within ${timeoutSeconds} seconds.`,
      run: upstream.run ?? null,
      provider: "apify",
      retryable: true,
      links: links(),
    }, true);
    logCall({ ...baseLog, ok: false, duration_ms: testNow() - started, error: "timeout" });
    return result;
  }
  if (upstream.error === "no_row") {
    const summary = upstream.summary ?? {};
    const result = toolResult({
      tool: TOOL_NAME,
      status: "error",
      charged: summary.charged ?? false,
      billed_event: summary.billed_event ?? null,
      run_id: typeof upstream.run?.id === "string" ? upstream.run.id : null,
      run_status: typeof upstream.run?.status === "string" ? upstream.run.status : null,
      hooks: [],
      script: [],
      shot_list: [],
      video_job_id: null,
      error_code: typeof summary.error_code === "string" ? summary.error_code : "no_kit_row",
      error_message: typeof summary.error_message === "string" ? summary.error_message : "The Actor finished without a kit row. The product page may be blocked, robots-disallowed, thin, missing or rejected for an unsupported claim. No kit charge applies.",
      rejected_claims: summary.rejected_claims ?? [],
      pricing: CATALOGUE.pricing,
      limits: limits(),
      links: links(),
    }, true);
    logCall({
      ...baseLog,
      ok: false,
      duration_ms: testNow() - started,
      run_id: typeof upstream.run?.id === "string" ? upstream.run.id : null,
      error_code: typeof summary.error_code === "string" ? summary.error_code : "no_kit_row",
      error: typeof summary.error_code === "string" ? summary.error_code : "no_kit_row",
    });
    return result;
  }
  const rows = upstream.rows ?? [];
  const first = rows[0] || {};
  const okRows = rows.filter((row) => row.status === "ok");
  const shaped = shapeKit(first, payload.productUrl, upstream.run ?? null);
  const result = toolResult(shaped, okRows.length === 0);
  logCall({
    ...baseLog,
    ok: okRows.length > 0,
    duration_ms: testNow() - started,
    run_id: shaped.run_id,
    status: shaped.status,
    charged: shaped.charged,
    billed_event: shaped.billed_event,
    hooks_count: objects(shaped.hooks as Json).length,
    scenes_count: objects(shaped.script as Json).length,
    error: okRows.length > 0 ? undefined : (typeof shaped.error_code === "string" ? shaped.error_code : "no_ok_row"),
  });
  return result;
}

function answer(id: Json, result?: unknown, error?: { code: number; message: string }): Record<string, unknown> {
  return { jsonrpc: "2.0", id, ...(error ? { error } : { result }) };
}

export async function handle(message: unknown): Promise<Record<string, unknown> | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return answer(isObject(message) && message.id !== undefined ? message.id : null, undefined, { code: -32600, message: "Invalid request" });
  }
  if (!Object.hasOwn(message, "id")) return null;
  const { id, method } = message;
  const params = isObject(message.params) ? message.params : {};
  if (method === "initialize") {
    const asked = params.protocolVersion;
    return answer(id, {
      protocolVersion: typeof asked === "string" && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: NAME, title: "Product Ad Script & Shot List MCP Server", version: VERSION },
      instructions: "One tool, product_url_to_reel_kit, turns a public product page URL into three opening hooks, a problem/solution voiceover script, a shot list with 9:16 AI-video prompts, page-grounded supporting facts and an optional video_job_id field. Set APIFY_TOKEN in the server environment. Pricing and limits are returned with every call.",
    });
  }
  if (method === "ping") return answer(id, {});
  if (method === "tools/list") return answer(id, { tools: PUBLIC_TOOLS });
  if (method === "resources/list") return answer(id, { resources: [] });
  if (method === "prompts/list") return answer(id, { prompts: [] });
  if (method === "tools/call") {
    try {
      return answer(id, await callTool(String(params.name || ""), params.arguments ?? {}));
    } catch (error) {
      if (error instanceof ValidationError) return answer(id, undefined, { code: -32602, message: error.message });
      return answer(id, undefined, { code: -32603, message: `Internal error: ${String(error).slice(0, 200)}` });
    }
  }
  return answer(id, undefined, { code: -32601, message: `Method not found: ${method}` });
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-V")) {
    process.stdout.write(`${NAME} ${VERSION}\n`);
    return 0;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`Usage: node dist/index.js\n\nStdio MCP server with tool: ${TOOLS.map((tool) => tool.name).join(", ")}.\nEnvironment: APIFY_TOKEN for paid calls; REEL_KIT_MCP_LOG for the call log path; REEL_KIT_MCP_RATE_LIMIT; REEL_KIT_MCP_TIMEOUT.\n`);
    return 0;
  }
  let buffer = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    buffer += chunk as string;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let response: Record<string, unknown> | null;
      try {
        response = await handle(JSON.parse(line));
      } catch {
        response = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
      }
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (error) => {
    process.stderr.write(`${String(error instanceof Error && error.stack ? error.stack : error)}\n`);
    process.exit(1);
  });
}
