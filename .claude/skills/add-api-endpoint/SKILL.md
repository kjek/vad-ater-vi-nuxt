---
name: add-api-endpoint
description: Add or change a Nitro server API route in server/api following this project's conventions for file naming, auth, DB helpers and errors. Use when creating a new endpoint, adding a server-side feature that the admin UI or frontend calls, or touching server/middleware/auth.ts.
---

# Add a server API endpoint

## File and route

- Routes are file-based under `server/api/`, with the HTTP method in the filename:
  `server/api/<resource>/index.get.ts`, `index.post.ts`, `[id].patch.ts`, `[id].delete.ts`.
- One `export default defineEventHandler(async (event) => { ... })` per file. `defineEventHandler`,
  `getRouterParam`, `readBody`, `getHeader`, `createError` and `prisma` are Nitro auto-imports, so don't import them.
- Import server code with the `~~/server/...` alias and shared app types with `~/types/...`.

## Keep handlers thin

Handlers parse input and call a helper. Put the logic in `server/helpers/`:

- `admin-db-helper.ts`: restaurant configs and `Configuration` key/value CRUD
- `db-helper.ts`: restaurant, menu and weekly-special queries
- `scraper-helper.ts`, `lunch-menu-helper.ts`: orchestration

Pure transformations go in `server/utils/` (and are what you unit test). Use the global `prisma` from
`server/utils/prisma.ts`; never `new PrismaClient()`.

Pattern used throughout:

```ts
import { updateThing } from '~~/server/helpers/admin-db-helper';
import type { UpdateThing } from '~~/server/types/thing';

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id');
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Bad Request' });
  }
  const body = await readBody<UpdateThing>(event);
  return await updateThing(id, body);
});
```

Request/response types go in `server/types/*.d.ts`. Types the frontend also uses go in `app/types/`.

## Auth: protected by default

`server/middleware/auth.ts` rejects every request without a session (401) **unless** the path is in
`publicRoutes`, starts with `/api/auth` or `/api/webauthn`, or is a Nuxt asset/prerender path.

- **Admin-only endpoint:** do nothing extra; the middleware protects it. (Some older handlers
  also call `getServerSession` from `#auth`; that's optional.)
- **Public endpoint:** add the exact path to `publicRoutes`. Note `publicRoutes.includes(event.path)`
  is an exact match, so query strings and dynamic segments won't match; use a `startsWith` check
  like the existing `/api/auth` one if you need that. Make sure the user really wants it public.
- **Machine-to-machine (cron-style):** follow `server/api/jobs/cron/index.post.ts`: make it public in the
  middleware and check a secret header against an env var inside the handler.

Never make an endpoint that writes data or triggers scraping public without a token check.

## Calling it from the frontend

- Read-on-load data: `useFetch` inside a Pinia store in `app/stores/` (see `use-restaurants.ts`).
- Admin actions that should show success/error toasts: `useToastFetch` from `app/composables/`.

## Finish

1. If you added a Prisma model or field, use the `db-migration` skill first.
2. Unit-test any new `server/utils` logic in `test/unit/` (mock helpers with `vi.mock` + `vi.hoisted`,
   as in `test/unit/generic.test.ts`).
3. Run the `verify-changes` skill.
