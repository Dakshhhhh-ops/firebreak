# @firebreak/web

The Firebreak website, https://firebreak-stellar.vercel.app, and its four read-only API functions. Every page runs in the visitor's browser: the testnet pages sign with keys made in the page, and the mainnet pages only read.

## Layout

| Folder             | What is in it                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/App.tsx`      | The router. Each `#/key` route is one entry of `pages`; every route is linked from `#/archive`.                                                               |
| `src/pages/`       | One file per page, and the parts that several pages share. A page's test sits next to it (`Rob.tsx`, `Rob.test.tsx`).                                         |
| `src/lib/`         | The logic the pages use, with no React in it: reading the chain, the lock's decision (`decide.ts`, a port of the contract), formats, the claims of `#/proof`. |
| `src/lab/`         | The stand-in network of `#/test`: runs the deployed contract files in the browser, in workers.                                                                |
| `src/real/`        | The copy of a real mainnet pool on that stand-in network (`#/copy`).                                                                                          |
| `src/api/`         | The Vercel functions `/api/verdict`, `/api/account`, `/api/price` and `/api/status`. Read only, no keys. `serve.ts` holds what they share.                    |
| `src/cli/`         | The `firebreak-price` command, packed by `scripts/build-package.mjs` and served from this site (see its README).                                              |
| `src/experiments/` | The pages `#/risk` and `#/resilience`, not part of the lock. `routes.tsx` adds them to the router, which marks them as experiments.                           |
| `src/generated/`   | Written by `scripts/build-data.mjs` from the repo's data files. Not committed.                                                                                |
| `rule/`            | `firebreak-core` compiled to WebAssembly (`rule.wasm`), so the page and the tests run the contract's own rule. Rebuild with `npm run rule`.                   |
| `test/`            | Recorded network answers that the API and page tests replay, and `planted.install.txt`.                                                                       |
| `scripts/`         | Build steps, and browser checks that run against a build (below).                                                                                             |

## Run, test, build

Node 22 or newer. `packages/sdk` must be installed too (`npm ci` there), since the site imports its source.

```sh
npm ci
npm run dev           # http://localhost:5173
npm test              # vitest: lib, pages, api, lab, real
npm run build         # tsc, vite, then the Vercel output with the API functions
npm run format:check  # prettier
```

Each of `dev`, `test` and `build` first runs `npm run data`, so `src/generated/` is always fresh. A data file that is missing becomes `null`, and the page says so.

Browser checks, run against `npm run build && npm run preview`:

| Command                   | What it checks                                                       |
| ------------------------- | -------------------------------------------------------------------- |
| `npm run test:theme`      | The menu and `#/archive` reach every route, at four widths, offline. |
| `npm run test:resilience` | Every preset of `#/resilience`, at desktop and phone width, offline. |
| `npm run test:lie`        | The price handle on the start page, at every width.                  |
| `npm run test:wallet`     | Real testnet transactions through the site, with a throwaway key.    |
| `npm run test:judge`      | The judge wallet on `#/rob`, timed against the real test network.    |

CI runs `npm test` (through `make test-js`), the build, Prettier and oxlint (`.github/workflows/ci.yml`); `pages.yml` runs `test:theme` and `test:lie` on a build made in CI.
