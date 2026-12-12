# B070 — Printing Press themed screens UI

Adds an original code-rendered platen, exact earned screen shop, paginated owned card/screen selection, outcome preview, server-only progress, pause/resume/cancellation review, accessible reveal and original issuance/print lineage. Typed owner APIs validate responses and bind claim/job/screen receipts to the request. Pending actions persist before submission and recover the original command after ambiguous replies, across navigation and native restarts. Account deletion clears owner-scoped intent. No proof provider, paid boost, local reward counter or live recipe is introduced.

Changed files: mobile Press component, pending storage and tests; typed collection client; navigation/gallery refresh; managed deletion cleanup; pending Press contract; UI guide, decisions, ticket status and this report. No database schema or persisted server behavior changes. B069's 193-case/two-pass recovery evidence remains the relevant database baseline.

Final `pnpm ci:quality` passed format/lint/strict types, 343 tests in 76 files and all 11 builds (`/tmp/deckforge-b070-quality-final.log`). `pnpm security:check` and staged whitespace checks passed. Physical screen-reader, native storage/restart and complete device journeys remain open; automated rendering does not close them. Next smallest ticket: B071 Trail Credit earning hub.

Local launch check: the prior development servers were absent, so `pnpm dev:api` and `pnpm dev:web` were started. HTTP GET localhost:8081 returned 200 and localhost:3001/health returned `status: ok`. The same commands launch the app in two terminals; open http://localhost:8081 and choose Printing Press. Managed-account/economy/provider configuration is still required for real actions; preview remains explicitly reward-free.

Metro JavaScript bundle returned HTTP 200 (5,245,832 bytes) and contained the actual Printing Press navigation, saved-action recovery and server-confirmed progress controls. This HTTP/bundle check is distinct from a physical-device or browser interaction test.
