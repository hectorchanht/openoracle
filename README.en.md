# OpenOracle

**[繁體中文](README.md) | [English](README.en.md)**

OpenOracle — a Dawn Studio project, founded 2026-11-21. Live at https://openoracle.dawnstudio.app/

Status: v0 is live. One read API serves DawnSci's graded constants, each value with its label and source, and every answer is logged.

- `GET /api/value?id=c`, `GET /api/value?q=G`, `GET /api/values`; usage in [llms.txt](https://openoracle.dawnstudio.app/llms.txt).
- `functions/_oracle.js` holds all the logic. This repo stores no value: each call reads https://dawnsci.dawnstudio.app/values.json (edge cache 60 s).
- Fill log: every answer writes one `oracle_fill` event to the Dawn PostHog project (without the text asked or an IP address).
- Tests: `node --test tests/*.test.mjs` (offline, Node >= 22.15); `node tests/oracle-live.mjs` (the deployed API).
