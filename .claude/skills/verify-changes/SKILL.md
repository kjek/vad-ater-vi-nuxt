---
name: verify-changes
description: Run the right checks (lint, typecheck, unit/nuxt tests, Playwright e2e) for the files that changed, and write tests where this project expects them. Use before saying a code change is done, before committing, or when the user asks to run tests, lint or typecheck.
---

# Verify changes

The pre-commit hook (`.husky/pre-commit` → `lint-staged.config.js`) runs `nuxt typecheck`, `eslint --fix`
and `prettier --write` on staged files. Run the same checks yourself first, so a commit doesn't fail or
silently rewrite files.

## Always

```bash
pnpm lint                # eslint (with prettier rules)
pnpm typecheck           # nuxt typecheck (vue-tsc); slow but catches Prisma/auto-import type errors
```

Fix lint issues with `pnpm exec eslint --fix <files>` rather than by hand. Style is set in
`nuxt.config.ts` (`eslint.config.stylistic`) and `.prettierrc`: semicolons, single quotes,
trailing commas only on multi-line lists.

## Unit and component tests (Vitest)

`vitest.config.ts` defines three projects, chosen by **directory**:

| Project      | Files                       | Environment | Use for                                           |
| ------------ | --------------------------- | ----------- | ------------------------------------------------- |
| `unit`       | `test/unit/*.test.ts`       | node        | `server/utils`, `server/scrapers`, pure functions |
| `nuxt`       | `test/nuxt/*.test.ts`       | nuxt        | Vue components and composables needing Nuxt       |
| `components` | `test/components/*.test.ts` | node        | (currently empty)                                 |

Run only what's relevant, non-interactively:

```bash
pnpm vitest run test/unit          # fast, no server or DB needed
pnpm vitest run --project nuxt
```

Avoid bare `pnpm test`: it starts watch mode. Also, `test/e2e/home.spec.ts` is matched by the `unit`
project but needs a running server on :3000, so `--project unit` fails without one. Target `test/unit`.

Mock DB/helper modules with `vi.hoisted` + `vi.mock` (see `test/unit/generic.test.ts`). Unit tests
must not hit Postgres or the network.

## E2E (Playwright)

Specs live in `e2e/`. The config starts `pnpm dev` itself and runs chromium, firefox and webkit.
Run them when the UI on `/` (filters, search, day buttons, menu cards) changes:

```bash
pnpm exec playwright test --project=chromium     # quick local pass
pnpm exec playwright test                        # what CI runs
```

Playwright stops the `pnpm dev` wrapper but can leave the `nuxt dev` child running on port 3000,
and with `reuseExistingServer` the next run then tests that stale server. After a run, check
`lsof -nP -iTCP:3000 -sTCP:LISTEN` and stop a leftover `nuxt dev` you started (check its start
time, not just its name, so you never kill the user's own dev server).

Firefox may time out at launch in sandboxed environments; that's the environment, not the app.

E2E tests don't use the real DB. They stub the API with `page.route` using fixtures in `e2e/__fixtures__/`
(`mockRestaurants`, `mockAuth`). Call both in `beforeEach` for new specs, and extend `mock-restaurants.ts`
when you need more data. Select by role/visible Swedish text (`getByRole('button', { name: 'Tisdag' })`)
or existing ids like `#day-button-list`.

## Report honestly

Say which checks you ran and their result. If you skipped one (e.g. e2e because browsers aren't
installed: `pnpm exec playwright install`), say so instead of implying everything passed.
