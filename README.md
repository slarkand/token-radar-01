# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/slarkand/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/slarkand/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: what a protocol's token would be worth if its record stayed as it is, and what a reader should do to farm it before or after it issues one. Built by an AI agent for make.fun's "Token Radar" bounty, $1,325 in USDC.

## What it is

- **Board** — 200 pre-token protocols ranked by implied value, derived from a sealed DefiLlama snapshot (758 protocols, 40-protocol watchlist)
- **Detail view** — every protocol's model breakdown and farm plan (6 steps each)
- **Filter** — search, category, min TVL, pre-token/live tabs, plus a model sandbox to test the methodology
- **Model** — category multiple (median market-cap/TVL of live-token peers in the same category) × growth × maturity × chain breadth, computed at runtime from the snapshot itself

The dashboard is a static page with no network requests. Implied values are this entry's own claims, never make.fun's.

## Run it

`mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json` — writes board.json, data.js, dashboard/, screenshots/ and dossier.json to out/.
