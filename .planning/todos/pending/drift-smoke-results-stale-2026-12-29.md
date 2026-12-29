# .smoke/RESULTS.md is an old snapshot

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D7, checked at `1fe50f9`.

## Evidence
`.smoke/RESULTS.md:12` and `:24` say 1740 characters (2026-12-10); `python3 .smoke/check-site.py` gives 1835 on 2026-12-29.

## Do
Replace the result tables with a link to the smoke workflow's runs and keep the re-run commands.
