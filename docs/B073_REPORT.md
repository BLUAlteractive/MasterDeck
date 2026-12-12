# B073 — Public safe POI/drop registry

Adds immutable public-category drop definitions, explicit UTC access windows/safety expiry, accessibility, cooldown/daily/capacity metadata, exact earned pool odds and licensed dataset matching. Five distinct creator/reviewer/publisher identities provide exact-hash SAFETY/RIGHTS/ECONOMY publication. Audited retirement disables new admission while preserving versions/reviews. Default policy has no live dataset or sites; no location proof or reward grant is introduced.

Changed files: drop contracts/tests; pure open-window helper/test; Prisma DropSite/DropReview models, migration and disposable reverse SQL; registry service/controllers/wiring; reusable earned original-art validation extraction; synthetic fixture/database tests; decisions, status, registry guide and report.

`pnpm ci:quality` passed format/lint/strict types, 357 tests in 82 files and all 11 builds (`/tmp/deckforge-b073-quality.log`). Owned `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION='do the next 15' pnpm ci:recovery` passed 198 database tests in 40 files twice, one optional load skip per pass; Prisma validation/deploy/seed; 109-table/57-asset clean restore/game replay with zero balance/origin mismatches; complete reverse migrations/reset/reseed (190 seconds, `/tmp/deckforge-b073-recovery.log`). `pnpm security:check` and staged whitespace checks passed. No existing database or production site changed.

Remaining gates: actual public-access/safety/rights review, operational disabling and real provider/device acceptance. These are not established by fixture attestations or green tests. Existing three moderate SVG tooling advisories remain recorded in B072. Next smallest ticket: B074 nearby drop proof and claim.
