---
name: fix-menu-parser
description: Diagnose and fix a restaurant whose lunch menu is scraped or parsed wrongly (missing days, dishes merged or split, footer/contact text leaking into the last day, empty menu). Use when the user reports a bad menu for a restaurant, adds a restaurant whose page doesn't parse, or wants to change server/scrapers/parser.ts.
---

# Fix a menu that parses wrong

The pipeline is: `server/scrapers/crawler.ts` (Playwright loads `lunchUrl`, returns `visibleText`)
→ `server/scrapers/parser.ts` (`parseMenu` → `parseMenuText`) → `server/scrapers/generic.ts`
(maps `ParsedDay[]` to `LunchMenu[]`, dishes joined with `\n`) → `server/helpers/db-helper.ts`
(`updateRestaurantFood` replaces the restaurant's `Menu` rows).

Almost every bug is in the parser, and the parser works on **plain visible text**, not HTML.
So always reproduce on the text first.

## 1. Get the real input text

Pick whichever is available:

- **Running dev server + admin session:** `GET /api/scrapers/debug/<restaurantId>` scrapes and logs
  `[SCRAPER DEBUG]` output on the server console.
- **No DB / no server (preferred for reproducing):** dump `visibleText` straight from the page:

  ```bash
  mkdir -p test/unit/__fixtures__/menus
  node -e "
  const { chromium } = require('playwright');
  (async () => {
    const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
    await p.goto(process.argv[1]); await p.waitForTimeout(1000);
    process.stdout.write(await p.locator('body').innerText()); await b.close();
  })();" '<lunchUrl>' > test/unit/__fixtures__/menus/<restaurant-slug>.txt
  ```

  Use the same viewport and 1s wait as `crawler.ts` so the text matches production.

Read the fixture. Note what the _correct_ result should be (days, dishes per day, weekly extras).

## 2. Fix it structurally, not with word lists

The parser deliberately has **no built-in list of junk words** ("kontakt", "boka", "catering", ...).
It recognises a menu by its shape: the days' own size, heading shapes, clock times, phone/e-mail
patterns, sentences, a price under every dish. Don't add a junk word to fix a page; find the
structural signal that makes the line not part of the menu and teach the parser that.

`parseMenu` still merges two lists from the `Configuration` table (editable in the admin UI,
`Metadata/EditModal.vue`): `ignored-metadata` (lines skipped) and `menu-stop-words` (words that end
the last day). They're an escape hatch only. Suggest one only if a site truly can't be handled
structurally, and ask the user before writing to their database. A test checks that every real page
parses identically with and without the production ignore list, so the parser must never depend on it.

## 3. Write a failing test first

Use the **pure** `parseMenuText(text, { ignore, stop })`: it never touches the DB, so no mocks are needed.
Put it in `test/unit/parser.test.ts` (create it if missing; the `unit` vitest project picks up `test/unit/*.test.ts`):

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMenuText } from '../../server/scrapers/parser';

const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/menus/${name}.txt`, import.meta.url), 'utf8');

describe('parseMenuText', () => {
  it('<restaurant>: <what was wrong>', () => {
    const menu = parseMenuText(fixture('<restaurant-slug>'));
    expect(menu.days.map((d) => d.day)).toEqual([
      'Måndag',
      'Tisdag',
      'Onsdag',
      'Torsdag',
      'Fredag',
    ]);
    expect(menu.days[4]!.dishes.map((d) => d.name)).toEqual([/* expected dishes */]);
  });
});
```

Assert on the specific thing that was broken, plus the day list. Avoid snapshotting `raw`.

Run: `pnpm vitest run test/unit/parser.test.ts`. It must fail for the reported reason before you change code.

## 4. Change the parser

Read the "How this works" comment at the top of `parser.ts` before editing. Key facts:

1. Lines are normalised and classified once by shape (day header, clock-time hours, contact
   patterns, price, running text, heading, short line, dish).
2. Day headers are grouped into ordered blocks (Mon→Tue→…). Opening hours and duplicated
   mobile/desktop markup become separate blocks.
3. The block with the most dishes wins (`pickBest`).
4. Only the **last** day has an open end. It takes at most as many dishes as the biggest other
   day (`cap` in `readTail`); after that only heading-shaped weekly sections may continue.
   Contact info, hours, a `Pris:` footer, a rule, a heading over running text, or two rejected
   lines in a row end the menu.
5. Weekly specials: section headings above the days (`readLeadingExtras`), after the last day,
   inline `Veckans X: dish` lines anywhere, and fixed priced menus (`findPricedLists`).

When you add a fixture, also add it to the "parses the same with or without the production ignore
list" `it.each` in `test/unit/parser.test.ts`.

Prefer the narrowest fix: a vocabulary/regex addition or a classification tweak beats changing
block selection. Day matching is Swedish and must tolerate missing diacritics (`m[åa]ndag`) and
abbreviations (`mån`, `tis`, …). Use the existing `BEFORE`/`AFTER` Unicode word boundaries, not `\b`
(which breaks on å/ä/ö).

## 5. Guard against regressions

Every fixture in `test/unit/__fixtures__/menus/` is a past bug. After the fix:

```bash
pnpm vitest run test/unit
```

All fixture tests must pass, not just the new one. If an older fixture breaks, the fix is too
broad. Narrow it rather than editing the old expectation, unless the user confirms the old
expectation was wrong.

Finish with the `verify-changes` skill (lint + typecheck).
