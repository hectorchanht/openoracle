# OpenOracle

**[繁體中文](README.md) | [English](README.en.md)**

OpenOracle — a Dawn Studio project, founded 2026-11-21. Live at https://openoracle.dawnstudio.app/

Status: v0 is live. One read API and one MCP server give DawnSci's graded constants, OpenVehicle's facts from Dawn canon and the product registry's public entries, each value with its label and source, and every answer is logged.

- `GET /api/value?id=c`, `GET /api/value?id=dawn.canon.premise`, `GET /api/value?id=product.openoracle`, `GET /api/value?q=G`, `GET /api/values`; usage in [llms.txt](https://openoracle.dawnstudio.app/llms.txt).
- MCP: `https://openoracle.dawnstudio.app/mcp` (Streamable HTTP, stateless), tools `get_value`, `list_values` and `prepare_correction`, the same answers as the API. `functions/_mcp.js` holds the protocol only.
- `functions/_oracle.js` holds the answers and the log. This repo stores no value: each call reads the owner, https://dawnsci.dawnstudio.app/values.json; for an id that starts with `dawn.`, https://openvehicle.dawnstudio.app/refs.json; for `product.`, https://dawnstudio.app/products.json (edge cache 60 s). `resolveProduct` names each public field it serves; any other registry field stays out.
- Fill log: every answer writes one `oracle_fill` event to the Dawn PostHog project (without the text asked or an IP address).
- Corrections: `GET /api/correction?id=&claim=&source=`, the MCP tool `prepare_correction` and the form on the page only write a report; they store and send nothing. The sender files it under their own GitHub account as a `[correction]` issue in the repo that owns the value (`dawnsci`, `openvehicle`, `dawn-studio`). Only the owner changes the value.
- Tests: `node --test tests/*.test.mjs` (offline, Node >= 22.15); `node tests/oracle-live.mjs` (the deployed API); `node tests/mcp-live.mjs` (the deployed MCP server, with the official SDK clients; the install line is in the file).
