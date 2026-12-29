# No analytics opt-out on the page

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` D2, checked at `1fe50f9`.

## Evidence
`index.html:84` promises "opt-out in footer/settings"; nothing calls `setOptOut` (`index.html:262`). The control on dawnstudio.app/privacy stores the choice for that origin only.

## Do
Add an opt-out control that calls `DA.setOptOut`. The footer is the shared dawn-chrome block, so prefer adding it there once for every product. Until then, correct the comment.
