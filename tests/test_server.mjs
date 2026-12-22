import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ValidationError,
  callTool,
  handle,
  logPath,
  resetRateLimitForTests,
  setFetchForTests,
  setNowForTests,
  setSleepForTests,
  shapeKit,
  validateArguments,
} from "../dist/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "dist", "index.js");
const SAMPLE = JSON.parse(fs.readFileSync(path.join(HERE, "..", "examples", "sample-output.json"), "utf8"));
const BLOCKED = JSON.parse(fs.readFileSync(path.join(HERE, "..", "examples", "blocked-output.json"), "utf8"));
const TOOLS = JSON.parse(fs.readFileSync(path.join(HERE, "..", "tools.json"), "utf8"));
const TOOL = TOOLS.tools[0];
const PRODUCT_URL = "https://www.peakdesign.com/products/tech-pouch";

function cleanEnv(values) {
  const keys = ["APIFY_TOKEN", "REEL_KIT_MCP_LOG", "REEL_KIT_MCP_RATE_LIMIT", "REEL_KIT_MCP_TIMEOUT"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  return () => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    setFetchForTests();
    setNowForTests();
    setSleepForTests();
    resetRateLimitForTests();
  };
}

function tempLog() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reel-kit-mcp-"));
  return path.join(dir, "calls.jsonl");
}

function payload(result) {
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

function jsonResponse(status, body) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { status, text: async () => text };
}

function mockApify({ rows = [SAMPLE], errorRow = null, summary = null, startStatus = 201 } = {}) {
  const calls = [];
  const fetchMock = async (url, options) => {
    const parsed = new URL(String(url));
    calls.push({ url: String(url), pathname: parsed.pathname, method: options?.method || "GET", body: options?.body ? JSON.parse(options.body) : null });
    if (parsed.pathname.endsWith("/runs")) {
      if (startStatus >= 400) return jsonResponse(startStatus, { error: { type: "invalid-input", message: "bad token" } });
      return jsonResponse(startStatus, { data: { id: "run123", status: "RUNNING", defaultDatasetId: "ds1", defaultKeyValueStoreId: "kv1" } });
    }
    if (parsed.pathname.includes("/actor-runs/")) {
      return jsonResponse(200, { data: { id: "run123", status: "SUCCEEDED", defaultDatasetId: "ds1", defaultKeyValueStoreId: "kv1" } });
    }
    if (parsed.pathname.includes("/datasets/")) {
      return jsonResponse(200, rows);
    }
    if (parsed.pathname.endsWith("/ERROR_REPORT")) {
      return errorRow ? jsonResponse(200, errorRow) : jsonResponse(404, { error: { type: "record-not-found" } });
    }
    if (parsed.pathname.endsWith("/RUN_SUMMARY")) {
      return summary ? jsonResponse(200, summary) : jsonResponse(404, { error: { type: "record-not-found" } });
    }
    return jsonResponse(404, { error: { type: "record-not-found" } });
  };
  return { fetchMock, calls };
}

test("initialize, tools/list and version work over stdio with one tool", async () => {
  const version = await new Promise((resolve) => {
    const child = spawn(process.execPath, [SERVER, "--version"], { env: { PATH: process.env.PATH || "" } });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("exit", (code) => resolve({ code, out: out.trim() }));
  });
  assert.equal(version.code, 0);
  assert.equal(version.out, "product-ad-script-shot-list-mcp 1.0.0");

  const child = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH || "", REEL_KIT_MCP_LOG: tempLog() }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { out += chunk; });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "product_url_to_reel_kit", arguments: { product_url: PRODUCT_URL } } });
  child.stdin.end();
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 0);
  const replies = out.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies.length, 3);
  assert.equal(replies[0].result.serverInfo.name, "product-ad-script-shot-list-mcp");
  assert.equal(replies[0].result.capabilities.tools.listChanged, false);
  assert.deepEqual(replies[1].result.tools.map((tool) => tool.name), ["product_url_to_reel_kit"]);
  assert.equal(replies[2].result.isError, true);
  const data = payload(replies[2].result);
  assert.match(data.error, /APIFY_TOKEN/);
  assert.match(data.sample_output, /examples\/sample-output\.json$/);
});

test("validation rejects missing, unknown, malformed and credentialed inputs", async () => {
  await assert.rejects(() => handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "missing_tool", arguments: {} } }).then((reply) => {
    if (reply.error) throw new ValidationError(reply.error.message);
    return reply;
  }), /Unknown tool/);
  assert.throws(() => validateArguments(TOOL, {}), /Missing required argument/);
  assert.throws(() => validateArguments(TOOL, { product_url: PRODUCT_URL, extra: 1 }), /Unknown argument/);
  assert.throws(() => validateArguments(TOOL, { product_url: "ftp://example.com/item" }), /must match/);
  assert.throws(() => validateArguments(TOOL, { product_url: "not a url" }), /must match/);
  assert.throws(() => validateArguments(TOOL, { product_url: "https://user:pass@example.com/item" }), /embedded credentials/);
  assert.throws(() => validateArguments(TOOL, { product_url: PRODUCT_URL, tone: "   " }), /must not be blank/);
  assert.deepEqual(validateArguments(TOOL, { product_url: PRODUCT_URL, tone: " skeptical-reviewer " }), { product_url: PRODUCT_URL, tone: "skeptical-reviewer" });
});

test("missing APIFY_TOKEN returns a clear error and logs without the URL", async () => {
  const log = tempLog();
  const restore = cleanEnv({ REEL_KIT_MCP_LOG: log });
  try {
    const result = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(result.isError, true);
    const data = payload(result);
    assert.match(data.error, /APIFY_TOKEN/);
    assert.equal(data.sample_output, "https://raw.githubusercontent.com/benthepythondev00/product-ad-script-shot-list-mcp/main/examples/sample-output.json");
    assert.equal(data.pricing.apify.events["product-reel-kit"].usd.free, 0.05);
    const entry = JSON.parse(fs.readFileSync(log, "utf8").trim());
    assert.equal(entry.error, "no_api_key");
    assert.equal(JSON.stringify(entry).includes("peakdesign"), false);
  } finally {
    restore();
  }
});

test("successful run returns hooks, script, shot_list, video_job_id null and logs without secrets", async () => {
  const log = tempLog();
  const restore = cleanEnv({ APIFY_TOKEN: "secret-apify-token", REEL_KIT_MCP_LOG: log });
  const { fetchMock, calls } = mockApify();
  setFetchForTests(fetchMock);
  setSleepForTests(async () => {});
  setNowForTests(() => 1700000000000);
  try {
    const result = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL, tone: "skeptical-reviewer" });
    assert.equal(result.isError, false);
    const data = payload(result);
    assert.equal(data.tool, "product_url_to_reel_kit");
    assert.equal(data.status, "ok");
    assert.equal(data.run_id, "run123");
    assert.equal(data.product.title, "Tech Pouch");
    assert.equal(data.hooks.length, 3);
    assert.equal(data.script.length, 5);
    assert.equal(data.shot_list.length, 5);
    assert.equal(data.script[0].voiceover_line, SAMPLE.scenes[0].voiceover_line);
    assert.equal(data.shot_list[0].video_prompt, SAMPLE.scenes[0].video_prompt);
    assert.equal(data.shot_list[0].shot_direction, SAMPLE.scenes[0].shot_direction);
    assert.equal(data.video_job_id, null);
    assert.equal(data.facts.length, 4);
    assert.equal(data.validation.page_grounded, true);
    const start = calls.find((call) => call.pathname.endsWith("/runs"));
    assert.equal(start.method, "POST");
    assert.deepEqual(start.body, { productUrl: PRODUCT_URL, tone: "skeptical-reviewer" });
    const parsed = new URL(start.url);
    assert.equal(parsed.pathname, "/v2/acts/benthepythondev~product-ad-script-shot-list-api/runs");
    assert.equal(parsed.searchParams.get("token"), "secret-apify-token");
    assert.equal(parsed.searchParams.get("memory"), "512");
    assert.equal(parsed.searchParams.get("timeout"), "140");
    const entry = JSON.parse(fs.readFileSync(log, "utf8").trim());
    assert.equal(entry.ok, true);
    assert.equal(entry.run_id, "run123");
    assert.equal(entry.hooks_count, 3);
    assert.equal(entry.scenes_count, 5);
    assert.equal(JSON.stringify(entry).includes("secret-apify-token"), false);
    assert.equal(JSON.stringify(entry).includes("peakdesign"), false);
    assert.equal(logPath(), log);
  } finally {
    restore();
  }
});

test("blocked page returns the real ERROR_REPORT row with $0 kit charge", async () => {
  const log = tempLog();
  const restore = cleanEnv({ APIFY_TOKEN: "secret-apify-token", REEL_KIT_MCP_LOG: log });
  const { fetchMock } = mockApify({ rows: [], errorRow: BLOCKED });
  setFetchForTests(fetchMock);
  setSleepForTests(async () => {});
  setNowForTests(() => 1700000000000);
  try {
    const result = await callTool("product_url_to_reel_kit", { product_url: "https://httpbin.org/status/403" });
    assert.equal(result.isError, true);
    const data = payload(result);
    assert.equal(data.status, "error");
    assert.equal(data.charged, false);
    assert.equal(data.error_code, "blocked_page");
    assert.match(data.error_message, /No kit charge applied/);
    assert.deepEqual(data.hooks, []);
    assert.deepEqual(data.script, []);
    assert.deepEqual(data.shot_list, []);
    assert.equal(data.video_job_id, null);
    const entry = JSON.parse(fs.readFileSync(log, "utf8").trim());
    assert.equal(entry.error, "blocked_page");
  } finally {
    restore();
  }
});

test("empty dataset falls back to RUN_SUMMARY error details", async () => {
  const restore = cleanEnv({ APIFY_TOKEN: "secret-apify-token", REEL_KIT_MCP_LOG: tempLog() });
  const { fetchMock } = mockApify({ rows: [], summary: { error_code: "generation_temporarily_unavailable", error_message: "Script generation service is temporarily unavailable. No kit charge was applied; please retry later.", charged: false } });
  setFetchForTests(fetchMock);
  setSleepForTests(async () => {});
  setNowForTests(() => 1700000000000);
  try {
    const result = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(result.isError, true);
    const data = payload(result);
    assert.equal(data.status, "error");
    assert.equal(data.charged, false);
    assert.equal(data.error_code, "generation_temporarily_unavailable");
    assert.match(data.error_message, /temporarily unavailable/);
  } finally {
    restore();
  }
});

test("Apify HTTP error and network timeout return structured errors", async () => {
  const restore = cleanEnv({ APIFY_TOKEN: "secret-apify-token", REEL_KIT_MCP_LOG: tempLog() });
  try {
    const { fetchMock } = mockApify({ startStatus: 500 });
    setFetchForTests(fetchMock);
    let result = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(result.isError, true);
    assert.equal(payload(result).upstream_status, 500);
    assert.match(payload(result).detail, /bad token/);

    setFetchForTests(async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); });
    result = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(result.isError, true);
    assert.equal(payload(result).retryable, true);
    assert.match(payload(result).error, /did not finish/);
  } finally {
    restore();
  }
});

test("local rate limit blocks a burst and is configurable", async () => {
  const restore = cleanEnv({ APIFY_TOKEN: "secret-apify-token", REEL_KIT_MCP_LOG: tempLog(), REEL_KIT_MCP_RATE_LIMIT: "1" });
  const { fetchMock } = mockApify();
  setFetchForTests(fetchMock);
  setSleepForTests(async () => {});
  setNowForTests(() => 1700000000000);
  try {
    const first = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(first.isError, false);
    const second = await callTool("product_url_to_reel_kit", { product_url: PRODUCT_URL });
    assert.equal(second.isError, true);
    assert.match(payload(second).error, /Local rate limit reached/);
    assert.equal(payload(second).retry_after_seconds, 60);
  } finally {
    restore();
  }
});

test("shapeKit maps scenes to script and shot_list without copying unknown fields", () => {
  const shaped = shapeKit(SAMPLE, PRODUCT_URL, { id: "run123", status: "SUCCEEDED" });
  assert.deepEqual(Object.keys(shaped.script[0]), ["scene_number", "beat", "start_s", "end_s", "voiceover_line", "on_screen_text"]);
  assert.deepEqual(Object.keys(shaped.shot_list[0]), ["scene_number", "beat", "start_s", "end_s", "shot_direction", "on_screen_text", "video_prompt", "supporting_fact_id", "supporting_fact", "editable_fields"]);
  assert.equal(shaped.script[0].video_prompt, undefined);
  assert.equal(shaped.video_job_id, null);
  assert.equal(shaped.raw.product_title, "Tech Pouch");
});
