# Product Ad Script & Shot List MCP Server

[![Apify Actor](https://img.shields.io/badge/Apify-product--ad--script--shot--list--api-1a1916)](https://apify.com/benthepythondev/product-ad-script-shot-list-api)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.benthepythondev00%2Fproduct--ad--script--shot--list-2f6f4f)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.benthepythondev00%2Fproduct-ad-script-shot-list/versions/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-amber)](LICENSE)

Give Claude, Cursor, VS Code or any MCP client one tool that turns a public product URL into a short-video reel kit: three distinct opening hooks, a problem/solution voiceover script, a scene-by-scene shot list, 9:16 AI-video prompts and page-grounded supporting facts.

The server is a small TypeScript program with zero runtime dependencies. Paid calls go to the live [Product Ad Script & Shot List Actor](https://apify.com/benthepythondev/product-ad-script-shot-list-api) on Apify with `APIFY_TOKEN` from the environment. The Actor returns the filming kit only and does not render an MP4 video.

## Tool

| Tool | What it returns | Cost | Key |
|---|---|---|---|
| `product_url_to_reel_kit` | One structured reel kit from one public product URL: `hooks` (3 distinct angles with supporting facts), `script` (beat and voiceover line per scene), `shot_list` (shot direction, on-screen text, 9:16 AI-video prompt and supporting fact per scene), `facts`, `validation`, `charged`, `billed_event`, `run_id` and `video_job_id` (`null` because no video is rendered). | Published Apify schedule: $0.05 per validated kit on Free and Bronze ($0.045 Silver, $0.04 Gold and above). Blocked, thin, missing or unsupported-claim pages carry a $0 kit charge. | `APIFY_TOKEN` |

## What a real call returns

The saved sample is one `ok` row from Apify run `NQFq7O8yk2cmSPbqJ` (dataset `cac2OPwbahayi86j1`, build 1.0.13, 21 December 2026) for `https://www.peakdesign.com/products/tech-pouch` with `tone: "direct-ugc"`. It has 3 hooks, 5 scenes and 4 extracted page facts:

```json
{
  "product": {
    "url": "https://www.peakdesign.com/products/tech-pouch",
    "title": "Tech Pouch",
    "brand": "Peak Design",
    "price": "49.95",
    "currency": "USD"
  },
  "hooks": [
    {
      "hook_id": "H1",
      "angle": "problem_interrupt",
      "opening_line": "Stop wasting time digging through a tangled mess of cables at the bottom of your bag.",
      "on_screen_text": "Stop digging for cables!",
      "supporting_fact_id": "F4",
      "supporting_fact": "Whether storing cables, everyday gear, or travel essentials, Tech Pouch offers unrivaled organization and ease of access."
    }
  ],
  "script": [
    {
      "scene_number": 1,
      "beat": "problem",
      "start_s": 0,
      "end_s": 4,
      "voiceover_line": "If your everyday gear and cables are always a mess in your bag, listen up.",
      "on_screen_text": "Messy cables?"
    }
  ],
  "shot_list": [
    {
      "scene_number": 1,
      "beat": "problem",
      "start_s": 0,
      "end_s": 4,
      "shot_direction": "Close-up of creator pulling a tangled ball of cords out of a backpack in a brightly lit room.",
      "video_prompt": "9:16 vertical smartphone video, bright daylight, close-up shot of hands struggling with tangled black charging cables inside a backpack.",
      "supporting_fact_id": "F4"
    }
  ],
  "video_job_id": null,
  "validation": {
    "schema_valid": true,
    "page_grounded": true,
    "distinct_hooks_count": 3,
    "scene_count": 5,
    "rejected_claims_count": 0
  }
}
```

The full 3-hook, 5-scene, 4-fact row is in [examples/sample-output.json](examples/sample-output.json) and the input that produced it is in [examples/sample-input.json](examples/sample-input.json). No API key is needed to read those files.

### Blocked or unusable pages return a specific error at $0 kit charge

When a page blocks retrieval, disallows `robots.txt`, returns 404 or exposes too few verifiable facts, the Actor returns a structured error (`charged: false`, `billed_event: null`) and the wrapper reads it from the run's `ERROR_REPORT`. A real blocked result from run `gDkYR8bEKbBedeXM8` for `https://httpbin.org/status/403` is in [examples/blocked-output.json](examples/blocked-output.json):

```json
{
  "status": "error",
  "charged": false,
  "billed_event": null,
  "hooks": [],
  "script": [],
  "shot_list": [],
  "video_job_id": null,
  "error_code": "blocked_page",
  "error_message": "The product page blocked automated access (HTTP 403). Use a publicly accessible product URL. No kit charge applied."
}
```

## Install

Requirements: Node.js 18 or newer. There are no runtime npm dependencies.

```bash
git clone https://github.com/benthepythondev00/product-ad-script-shot-list-mcp.git
cd product-ad-script-shot-list-mcp
node dist/index.js --version
```

Create an Apify API token at [console.apify.com/settings/integrations](https://console.apify.com/settings/integrations).

### Claude Desktop, Cursor and VS Code (local stdio)

```json
{
  "mcpServers": {
    "product-ad-script-shot-list": {
      "command": "node",
      "args": ["/absolute/path/to/product-ad-script-shot-list-mcp/dist/index.js"],
      "env": {
        "APIFY_TOKEN": "YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

A copy-paste file is in [mcp.json](mcp.json).

### Claude Code

```bash
claude mcp add product-ad-script-shot-list \
  --env APIFY_TOKEN=YOUR_APIFY_TOKEN \
  -- node /absolute/path/to/product-ad-script-shot-list-mcp/dist/index.js
```

Claude Desktop can also install the bundled release `product-ad-script-shot-list-mcp.mcpb` from the [Releases page](https://github.com/benthepythondev00/product-ad-script-shot-list-mcp/releases). The bundle asks for your Apify token during install.

### ChatGPT (remote connector)

ChatGPT connectors need a remote MCP URL. Use the hosted Apify MCP endpoint for the same Actor:

```json
{
  "mcpServers": {
    "product-ad-script-shot-list": {
      "url": "https://mcp.apify.com/?tools=benthepythondev/product-ad-script-shot-list-api",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

In ChatGPT, open Settings, Connectors, Advanced settings, enable Developer mode, then create a connector with the URL `https://mcp.apify.com/?tools=benthepythondev/product-ad-script-shot-list-api` and authenticate with your Apify token. The hosted endpoint exposes the same Actor as the tool `benthepythondev--product-ad-script-shot-list-api`. The local stdio server above is for desktop MCP clients such as Claude Desktop, Cursor, VS Code and Claude Code.

## Pricing and limits

### Apify pay per event

The Actor's published pricing schedule lists the `product-reel-kit` event effective `2027-01-04T11:05:15Z`:

| Event | Free and Bronze | Silver | Gold and above | Charged when |
|---|---|---|---|---|
| `product-reel-kit` | $0.050 per kit | $0.045 per kit | $0.040 per kit | One validated, page-grounded reel kit row is delivered |

Blocked pages, `robots.txt` disallows, 404 or missing pages, thin pages with too few verifiable facts and unsupported-claim results carry a $0 kit charge. The [Apify pricing page](https://apify.com/benthepythondev/product-ad-script-shot-list-api/pricing) is authoritative, and the active schedule can differ before `2027-01-04T11:05:15Z`. During a pricing transition window Apify can bill a separate `apify-actor-start` platform event; the Actor's `RUN_SUMMARY` reports `separate_start_fee_configured` and `separate_start_fee_usd` (the 21 December 2026 sample run reported $0.000045).

### This server's guardrails

- One kit row per run on the Actor at 512 MB memory.
- 12 paid calls per minute per process (`REEL_KIT_MCP_RATE_LIMIT`, 1 to 600).
- 150 second end-to-end timeout (`REEL_KIT_MCP_TIMEOUT`, 30 to 240 seconds).
- The wrapper does not expose the Actor's optional BYOK `geminiApiKey` field; it uses the built-in generator included in the per-kit price.
- `product_url` must be a public `http` or `https` URL without embedded credentials. The Actor checks `robots.txt`, refuses private network addresses and never bypasses logins or CAPTCHAs.

## Call logging

Every `tools/call` appends one JSON line to `~/.product-ad-script-shot-list-mcp/calls.jsonl` (override with `REEL_KIT_MCP_LOG`). Each line records `ts`, `tool`, `ok`, `duration_ms`, `run_id`, `status`, `charged`, `billed_event`, `hooks_count`, `scenes_count` and `error`. The log never stores your API token or the full product URL.

| Variable | Default | Purpose |
|---|---|---|
| `APIFY_TOKEN` | empty | Apify API token required for `product_url_to_reel_kit` |
| `REEL_KIT_MCP_LOG` | `~/.product-ad-script-shot-list-mcp/calls.jsonl` | Local call log path |
| `REEL_KIT_MCP_RATE_LIMIT` | `12` | Paid calls allowed per minute per process |
| `REEL_KIT_MCP_TIMEOUT` | `150` | End-to-end timeout in seconds, 30 to 240 |

## Prompts to try

- "Use product_url_to_reel_kit on https://www.peakdesign.com/products/tech-pouch with tone direct-ugc. Show the three hooks and the first shot."
- "Turn this Shopify product URL into a 25 second TikTok Shop script with a skeptical-reviewer tone and list the scene timings."
- "Read the saved examples/sample-output.json and explain which fields are editable before I film."

## FAQ

### What does product_url_to_reel_kit return?

One JSON object with `product` metadata (`url`, `canonical_url`, `title`, `brand`, `price`, `currency`), `hooks` (3 distinct opening angles with supporting facts), `script` (one beat and voiceover line per scene), `shot_list` (shot direction, on-screen text, 9:16 AI-video prompt, supporting fact and editable fields per scene), `facts`, `validation`, `charged`, `billed_event`, `run_id`, `video_job_id`, `pricing`, `limits` and the full upstream `raw` row.

### Why is video_job_id null?

The Actor returns an editable filming kit only. It does not render an MP4 video or create a render job, so `video_job_id` stays `null` unless an upstream row provides one. Use the `shot_list[].video_prompt` values with your own video tool or editor after you edit any line locally.

### Do I need an Apify token?

Yes. Set `APIFY_TOKEN` in the server environment. Create one at [console.apify.com/settings/integrations](https://console.apify.com/settings/integrations). The hosted Apify MCP connector for ChatGPT accepts the same token as a Bearer header.

### How much does one call cost?

The published Apify schedule charges $0.05 per validated kit on the Free and Bronze plans ($0.045 Silver, $0.04 Gold and above), with no kit charge on blocked, thin, missing or unsupported-claim pages. Check the [live pricing page](https://apify.com/benthepythondev/product-ad-script-shot-list-api/pricing) before a paid run; during a pricing transition window Apify can bill a separate start event.

### Does the server keep my token or product URL?

No. The token is sent only to Apify as part of each API request, and the local call log records the run id, status and counts without the token or full product URL. The Actor checks `robots.txt`, refuses private or local addresses and does not collect personal user data.

### Which product pages work?

Publicly accessible product pages that permit automated retrieval and expose verifiable product metadata, such as Shopify JSON, JSON-LD `Product` schema, OpenGraph tags or visible product text. Pages behind login walls, CAPTCHA or heavy bot walls return `blocked_page` with a $0 kit charge instead of bypassing access controls.

### Is this affiliated with Peak Design, TikTok or the sample brand?

No. The sample uses a public product page and public metadata. This is an independent product and is not affiliated with or endorsed by Peak Design, TikTok, Shopify or any brand whose public page is read.

## Other surfaces

- [Apify Actor](https://apify.com/benthepythondev/product-ad-script-shot-list-api) and its [Markdown mirror](https://apify.com/benthepythondev/product-ad-script-shot-list-api.md)
- [Apify pricing page](https://apify.com/benthepythondev/product-ad-script-shot-list-api/pricing)
- [Hosted Apify MCP endpoint](https://mcp.apify.com/?tools=benthepythondev/product-ad-script-shot-list-api)
- [Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.benthepythondev00%2Fproduct-ad-script-shot-list/versions/latest)
- [Glama server page](https://glama.ai/mcp/servers/benthepythondev00/product-ad-script-shot-list-mcp)
- [llms.txt](llms.txt) and [sample outputs](examples/sample-output.json)

## License

MIT. See [LICENSE](LICENSE).
