# Remote branch dawn-chrome is superseded and shares no history with main

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D8, checked at `1fe50f9`.

## Evidence
`git merge-base main origin/dawn-chrome` prints nothing. The branch (`3e9fdc9`, 2026-12-10) has the old header/footer and lacks `_routes.json`, `functions/_middleware.js` and `tests/`.

## Do
Never merge it. It also holds the only copy of the pre-2026-12-25 commits seen in this sweep, so keep a tag or bundle of it before deleting the branch.
