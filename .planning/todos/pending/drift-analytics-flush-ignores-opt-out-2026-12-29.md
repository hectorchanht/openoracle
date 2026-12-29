# Opt-out in one tab does not silence other open tabs

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D4, checked at `1fe50f9`. The fix belongs in `hectorchanht/dawn-analytics`, not here.

## Evidence
`flush()` (`index.html:199-204`) and `endSession()` do not call `optedOut()`. With shared 1.5.0 inlined in a temp copy, `tests/index-page.test.mjs:125` fails: the tab sends on close after an opt-out made elsewhere.

## Do
In the shared module, check `optedOut()` before sending and drop the queue when it is true, while still letting `setOptOut(true)` send its one last event. Then re-inline here. The opennews audit of the same date filed the same gap: fix once.
