# No CLAUDE.md or AGENTS.md

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D6, checked at `1fe50f9`.

## Evidence
The rules sit in comments: `functions/_middleware.js:1-4`, `dawn-chrome.json:2`, `404.html:11`, `.smoke/check-site.py:4-7`, `tests/middleware.test.mjs:2`.

## Do
Add a short `CLAUDE.md` following `~/.claude/claude-md-standard.md`: a new root file needs the allowlist (dawn-publish `sync`); never hand-edit the chrome, 404, analytics or smoke copies, and where each one's source is; run `node --test tests/*.test.mjs`.
