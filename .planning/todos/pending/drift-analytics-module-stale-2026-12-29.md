# Inlined Dawn Analytics is 1.1.0, shared module is 1.5.0

Severity: high. Source: `.planning/audits/drift-2026-12-29.md` D1, checked at `1fe50f9`.

## Evidence
`index.html:160-172` sends no `$ip`, `$geoip_disable` or `$process_person_profile`. `index.html:247-255` disables itself before `flush()`, so `session_end` is never sent.

## Do
1. In a `hectorchanht/dawn-analytics` checkout: `node scripts/check-inline.mjs --write <openoracle>/index.html`. Do not hand-edit the block.
2. In `tests/index-page.test.mjs:161-166`, drop the `todo` and expect `duration_s` instead of `duration_bucket`.
3. `tests/index-page.test.mjs:125` then fails: that is a real gap in the shared module, see `drift-analytics-flush-ignores-opt-out-2026-12-29.md`. Fix it there first, or mark the test `todo`; do not delete it.
4. Run `check-inline.mjs` in CI so the next stale copy turns red.
