# Agentic Insights

Local dashboard that reads Codex and Claude Code usage artifacts from your machine and estimates your water, energy, and carbon usage to help you understand your coding-agent activity.

## Launch in one command

Requires Node `18+`.

```bash
npx agentic-insights@0.2.0
```

That command starts a local server, opens the dashboard in your browser, and reads local coding-agent usage from your own machine.

If you want a reusable command instead:

```bash
npm install -g agentic-insights
agentic-insights
```

Supported launcher flags:

```bash
agentic-insights --port 3001 --host 127.0.0.1
agentic-insights --codex-home /path/to/.codex
agentic-insights --no-open
```

## Run locally from the repo

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:5173`
- API: `http://localhost:3001`

## What the app reads

By default the backend reads:

- `~/.codex/sessions`
- `~/.codex/archived_sessions`
- `~/.codex/log/codex-tui.log`
- `~/.claude/projects`
- `~/.claude/usage-data/session-meta`

You can override the Codex home directory with `CODEX_HOME=/path/to/.codex` or `agentic-insights --codex-home /path/to/.codex`. Claude Code usage is read from the default `~/.claude` home for the current user.

## What the dashboard shows

- Total token usage
- Total estimated water usage with low, central, and high bounds
- Total estimated energy usage
- Total estimated operational carbon usage
- Water, energy, or carbon usage aggregated by day, week, or month
- Coverage information for supported, excluded, and unestimated usage

## Methodology

### 1. Token extraction is exact from local logs

For each session file the backend reads only the fields needed for this dashboard:

- `session_meta`
- `turn_context`
- `event_msg` where `payload.type === "token_count"`

The parser treats `total_token_usage.total_tokens` as a cumulative session total and converts it into per-event deltas.

If `last_token_usage` is present, those split token counts are used directly.

If `last_token_usage` is missing but `total_token_usage.{input,output,cached_input}` is present, the backend derives split counts from differences between consecutive cumulative totals.

If a session has no usable `total_token_usage` rows at all, the backend can still recover token totals from `codex-tui.log`, but those events are marked `token_only` because split token counts are unavailable.

For Claude Code usage, the backend reads assistant message usage rows from `~/.claude/projects/*.jsonl` and converts those into per-message token events. If a Claude session has no usable per-message rows, the backend can fall back to `~/.claude/usage-data/session-meta/*.json` for a session-level summary event.

### 2. Tokens are converted into a cost-equivalent proxy

The UI does not show USD, but the app uses a bundled pricing snapshot generated from Portkey's MIT-licensed models catalog as a stable weighting proxy for relative inference intensity [3-8].

The runtime stays offline-safe for `npx` users. Pricing data is refreshed by maintainers with:

```bash
npm run sync:pricing
```

For each supported event:

```text
eventCostUsd =
  inputTokens / 1,000,000 * inputPrice
  + cachedInputTokens / 1,000,000 * cachedInputPrice
  + outputTokens / 1,000,000 * outputPrice
```

The app bundles the generated Portkey snapshot rather than maintaining a small handwritten table in the repo. The live UI exposes the current priced model catalog, and maintainers can refresh it with `npm run sync:pricing`.

### 3. The app calibrates against your own local usage history

Absolute litres per token are not observable from local coding-agent logs.

So the app creates a local reference event cost on first run:

```text
referenceEventCostUsd = median(eventCostUsd)
```

This median is computed across all supported positive-usage events found in your local history and persisted to:

- Linux: `~/.cache/agentic-insights/calibration.json`
- macOS: `~/Library/Caches/agentic-insights/calibration.json`
- Windows: `%LOCALAPPDATA%\agentic-insights\calibration.json`

You can override the cache location with `AGENTIC_INSIGHTS_CACHE_DIR=/path/to/cache`.

This makes the dashboard stable across refreshes while still being anchored to the token mix in your own logs.

### 4. The app converts the weighted proxy into water

The app uses three benchmark coefficients taken from Li, Yang, Islam, and Ren's "Making AI Less 'Thirsty'" benchmark discussion [1,2].

These values come from the paper's "total water for each request" benchmarks for a GPT-3 medium-sized request with `10` input tokens and `50` output tokens:

- Low: `0.010585 L` from Georgia
- Central: `0.016904 L` from the U.S. average
- High: `0.029926 L` from Arizona

For each supported event:

```text
lowLitres = eventCostUsd / referenceEventCostUsd * 0.010585
centralLitres = eventCostUsd / referenceEventCostUsd * 0.016904
highLitres = eventCostUsd / referenceEventCostUsd * 0.029926
```

In this app, those literature values act as low, central, and high benchmark anchors after pricing-weighted usage has been normalized by your local median event.

They are not a physical measurement from your machine.

### 5. The app also converts the weighted proxy into energy

Energy uses the same normalized `eventCostUsd / referenceEventCostUsd` multiplier as water, but applies a single benchmark request energy of `0.004 kWh` [1,2,9].

For each supported event:

```text
energyKwh = eventCostUsd / referenceEventCostUsd * 0.004
```

This keeps the energy estimate consistent with the water estimate while avoiding a made-up uncertainty band. The number is still directional rather than a direct watt-hour reading from your device or the remote data center [10].

### 6. The app also converts energy into carbon

Carbon starts with the same benchmarked energy estimate and applies a single global electricity emissions factor of `0.445 kg CO2/kWh` from the IEA's 2024 global average electricity intensity [11,12].

For each supported event:

```text
carbonKgCo2 = energyKwh * 0.445
```

Equivalently:

```text
carbonKgCo2 = eventCostUsd / referenceEventCostUsd * 0.00178
```

where `0.00178 kg CO2` is the carbon footprint of the benchmark `0.004 kWh` request after applying the same global factor.

This is an operational electricity-related CO2 estimate for supported inference activity. It is not a direct meter reading, and it is not a full lifecycle footprint for chip fabrication, data-center construction, or end-user device manufacturing [11,12].

### 7. What is excluded from water, energy, and carbon totals

The app intentionally does not guess when it lacks enough information.

Excluded from water, energy, and carbon totals:

- Unsupported providers and models, such as local `ollama` sessions
- `token_only` fallback events recovered from TUI totals without split token counts

These still appear in token totals and coverage summaries so the dashboard stays honest about what is and is not estimated.

### 8. Why this is an estimate, not a meter reading

The dashboard is exact about tokens, but estimated about water, energy, and carbon.

The main uncertainty comes from three places:

- OpenAI price ratios are being used as a compute-intensity proxy, not as billed spend shown to the user
- The local median calibration step is a normalization choice, not a physical measurement
- The water low/central/high coefficients, the `0.004 kWh` energy anchor, and the `0.445 kg CO2/kWh` carbon factor are literature and standards-based anchors reused as normalized defaults for coding-agent events [1,2,9,10,11,12]

## API

- `GET /api/overview`
- `GET /api/timeseries?bucket=day|week|month&tz=Europe/London`
- `GET /api/methodology`

`tz` should be an IANA timezone such as `Europe/London` or `America/Los_Angeles`. The frontend sends the browser timezone so day/week/month aggregation follows the user's local calendar boundaries.

## Quality checks

```bash
npm run sync:pricing
npm run lint
npm run test
npm run build
npm run test:pack
```

## Release

Releases are cut from GitHub Actions on tags like `v0.2.0`.

The release workflow:

1. Runs `npm run lint`, `npm run test`, `npm run build`, and `npm run test:pack`
2. Publishes `agentic-insights` to npm through trusted publishing
3. Creates a GitHub Release from `.github/release-notes/vX.Y.Z.md`

Before cutting a release:

1. Configure npm trusted publishing for `max-stoddard/agentic-insights` and `.github/workflows/release.yml`
2. Add a matching release notes file at `.github/release-notes/vX.Y.Z.md`
3. Run the release workflow for the existing tag from GitHub Actions using the `tag_name` input
4. Verify the version is available from npm and its GitHub Release exists

Daily pricing updates run without a pull request or human approval. The pricing workflow:

1. Fetches and validates the latest Portkey catalog at an exact commit
2. Exits without a release when model pricing is unchanged
3. Validates the exact release patch on Linux, macOS, and Windows
4. Atomically pushes the tested commit and tag to `main`, then calls the release workflow

A single GitHub issue is maintained only while Portkey pricing cannot be fetched or validated. Other workflow
failures remain visible in GitHub Actions and are retried without creating issues.

## References

[1] Li P, Yang J, Islam MA, Ren S. Making AI Less "Thirsty". Commun ACM. 2025;68(7):54-61. doi:10.1145/3724499

[2] Li P, Yang J, Islam MA, Ren S. Making AI Less "Thirsty": Uncovering and Addressing the Secret Water Footprint of AI Models [Internet]. arXiv:2304.03271; 2023 [cited 2026 Mar 9]. Available from: https://arxiv.org/abs/2304.03271

[3] OpenAI. Pricing [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://openai.com/api/pricing/

[4] OpenAI. GPT-5.1-Codex Mini model [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://developers.openai.com/api/docs/models/gpt-5.1-codex-mini

[5] OpenAI. GPT-5.1-Codex Max model [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://developers.openai.com/api/docs/models/gpt-5.1-codex-max

[6] OpenAI. GPT-5.2-Codex model [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://developers.openai.com/api/docs/models/gpt-5.2-codex

[7] OpenAI. GPT-5.3-Codex model [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://developers.openai.com/api/docs/models/gpt-5.3-codex

[8] OpenAI. GPT-5.4 model [Internet]. 2026 [cited 2026 Mar 9]. Available from: https://developers.openai.com/api/docs/models/gpt-5.4

[9] Brown T, Mann B, Ryder N, et al. Language Models are Few-Shot Learners. Adv Neural Inf Process Syst. 2020;33:1877-1901. Available from: https://papers.nips.cc/paper/2020/file/1457c0d6bfcb4967418bfb8ac142f64a-Paper.pdf

[10] Luccioni AS, Luccioni A, Dumas M, et al. Estimating the Carbon Footprint of BLOOM, a 176B Parameter Language Model. J Mach Learn Res. 2023;24(253):1-15. Available from: https://jmlr.org/papers/v24/23-0069.html

[11] International Energy Agency. Electricity 2025: Emissions [Internet]. 2025 [cited 2026 Mar 15]. Available from: https://www.iea.org/reports/electricity-2025/emissions

[12] GHG Protocol. Scope 2 Guidance [Internet]. [cited 2026 Mar 15]. Available from: https://ghgprotocol.org/scope_2_guidance
