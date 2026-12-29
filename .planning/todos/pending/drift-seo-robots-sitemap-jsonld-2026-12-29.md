# No robots.txt, sitemap or JSON-LD in the repo

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D5, checked at `1fe50f9`.

## Evidence
`/sitemap.xml` answers 404. `/robots.txt` answers 200 with text that is not in this repo. `index.html:3-20` has no JSON-LD. `site.webmanifest` lists only a 192 px icon.

## Do
Add `robots.txt` (naming the sitemap), `sitemap.xml`, a JSON-LD block and a 512 px icon. Run dawn-publish `sync` afterwards, or the new files answer 404. Check how the live robots.txt combines with the repo's file after deploy.
