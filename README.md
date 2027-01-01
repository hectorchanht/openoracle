# OpenOracle

**[繁體中文](README.md) | [English](README.en.md)**

OpenOracle：Dawn Studio 項目，創立於 2026-11-21。線上版本：https://openoracle.dawnstudio.app/

狀態：v0 已上線。讀取 API 及 MCP server 供應 DawnSci 已評級常數、OpenVehicle 之 Dawn canon 事實及 product registry 之公開資料，每個值附標籤及來源，每次回答均有紀錄。

- `GET /api/value?id=c`、`GET /api/value?id=dawn.canon.premise`、`GET /api/value?id=product.openoracle`、`GET /api/value?q=G`、`GET /api/values`；用法見 [llms.txt](https://openoracle.dawnstudio.app/llms.txt)。
- MCP：`https://openoracle.dawnstudio.app/mcp`（Streamable HTTP，stateless），tools 為 `get_value`、`list_values` 及 `prepare_correction`，答案與 API 相同。`functions/_mcp.js` 只含 protocol。
- `functions/_oracle.js` — 答案及紀錄邏輯。此 repo 不存任何數值：每次讀取原主：https://dawnsci.dawnstudio.app/values.json，`dawn.` 開首之 id 則讀 https://openvehicle.dawnstudio.app/refs.json，`product.` 開首則讀 https://dawnstudio.app/products.json（edge cache 60 秒）。`resolveProduct` 逐一列明所供應之公開欄位，registry 其他欄位一律不供應。
- 填入紀錄：每次回答於 Dawn PostHog project 寫入一個 `oracle_fill` event（不含提問文字及 IP）。
- 更正：`GET /api/correction?id=&claim=&source=`、MCP tool `prepare_correction` 及頁面表格均只寫好報告，不儲存亦不提交。由 sender 以自己的 GitHub 帳戶，於數值原主之 repo（`dawnsci`、`openvehicle`、`dawn-studio`）建立 `[correction]` issue；只有原主可更改數值。
- 測試：`node --test tests/*.test.mjs`（offline，Node ≥ 22.15）；`node tests/oracle-live.mjs`（已 deploy 的 API）；`node tests/mcp-live.mjs`（已 deploy 的 MCP server，以官方 SDK client 測試，安裝指令見檔案開首）。
