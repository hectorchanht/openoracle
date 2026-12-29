# CI never runs tests/

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` D3, checked at `1fe50f9`.

## Evidence
No file in `.github/workflows/` calls `node --test`. `tests/middleware.test.mjs:2` needs Node >= 22.15; `.github/workflows/dawn-chrome.yml:12` pins 20.

## Do
Add a workflow on push and pull_request that runs `node --test tests/*.test.mjs` on Node 24, the version `dawn-publish.yml` uses. Move `dawn-chrome.yml` to 24 too.
