# B072 dependency audit follow-up

The 12 December 2026 audit after the SDK-compatible location install found 32 advisories in existing tooling/runtime paths: one critical, ten high, nineteen moderate and two low. No finding was attributed to expo-location. The earlier October audit result does not establish current safety.

Apply exact scoped overrides and compatible same-major patches, preserve the installed Expo/React Native/Zod major versions and validate actual CLI/build/socket/database paths:

| Dependency path                                                | Patched selection | Evidence                                                                                                                                      |
| -------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| ESLint, foreground-child and Expo spawn wrappers → cross-spawn | 7.1.1             | [Command injection advisory](https://github.com/advisories/GHSA-w3gc-668g-rf8f)                                                               |
| Prisma config → effect                                         | 3.22.1            | [Schema regex advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw)                                                                    |
| Socket.IO → engine.io                                          | 6.6.13            | [Engine.IO memory exhaustion](https://github.com/advisories/GHSA-c8pq-854x-25q2)                                                              |
| Existing ws 7/8 paths                                          | 7.5.14 / 8.23.0   | [WebSocket pong buffering](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)                                                                 |
| Existing minimatch and glob overrides                          | 11.0.10 / 14.0.6  | [Minimatch compilation regression](https://github.com/advisories/GHSA-cf2h-pxjq-68xw); audit also requires later same-line moderate/low fixes |
| Existing node-forge / terser paths                             | 1.4.4 / 5.51.3    | Current package audit patched ranges                                                                                                          |
| Admin Next                                                     | 16.4.5            | Current package audit patched range; patch release only                                                                                       |

Intermediate audits surfaced additional cross-spawn parents after the first path was patched; all existing vulnerable wrapper paths were addressed rather than treating the first displayed path as exhaustive. Frozen install and final high/critical audit are recorded in B072_REPORT. No arbitrary global major upgrade was used.

Three moderate css-what advisories remain in the existing SVG tooling path. Its selected 6.x parser requires a reviewed upstream/consumer upgrade to reach the patched 8.x branch. Do not force that parser major under its existing consumer as an untested override. Track this as an open dependency/release review item, keep arbitrary untrusted SVG/selector input out of this build-tool path, and rerun the audit before release. A green high-threshold check does not mean zero advisories or production approval.
