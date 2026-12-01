import { getConfiguration } from '~~/server/helpers/admin-db-helper';

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

export interface ParsedDish {
  name: string;
  price?: string;
  /** Text written under the dish, e.g. "serveras med sallad". */
  description?: string;
}

export interface ParsedDay {
  day: string | null;
  date: string | null;
  dishes: ParsedDish[];
  /** Set when the restaurant says it is closed that day ("Stängt"). */
  closed?: boolean;
}

/** Items that are not tied to a weekday, e.g. "Veckans vegetariska". */
export interface ParsedExtra {
  label: string;
  dishes: ParsedDish[];
}

export interface ParsedMenu {
  days: ParsedDay[];
  extras?: ParsedExtra[];
  /** Week number if the page states one ("Vecka 44", "v. 43"). */
  week?: number;
  /** General lunch price if the page states one ("Pris: 165 kr"). */
  price?: string;
  raw: string;
}

export interface ParseMenuOptions {
  /** Lines containing one of these words are skipped (they do not end the menu). */
  ignore?: string[];
  /**
   * Words that mark the end of the menu. Not needed for normal pages (see "How this works");
   * an escape hatch for a site the structural rules get wrong.
   */
  stop?: string[];
}

/* ------------------------------------------------------------------ *
 * How this works (read this first)
 *
 * Scraped pages are noisy, so instead of "find the menu text" we
 *   1. turn the text into clean lines and classify every line once by its
 *      SHAPE: day header, opening hours (clock times), contact info
 *      (phone / e-mail / url / postcode patterns), price, running text
 *      (sentences), heading, short line, dish ...
 *   2. group day headers into *blocks* (Mon -> Tue -> Wed ... in order,
 *      not interrupted by contact info, hours or a week title). Opening
 *      hours, tab bars and duplicated mobile/desktop markup become
 *      separate blocks,
 *   3. keep the block that actually contains the most dishes,
 *   4. for every day except the last one the next header is the
 *      boundary. Only the LAST day has an open end. Instead of a list of
 *      "stop words" we let the menu describe itself: the last day takes
 *      at most as many dishes as the biggest other day. After that only
 *      a heading-shaped weekly section ("VECKANS SALLAD", "Alltid på X")
 *      may continue, and contact info, opening hours, a "Pris:" footer, a
 *      rule, a heading followed by running text, or two lines in a row
 *      that are not accepted end the menu,
 *   5. weekly specials come from section headings right above the days,
 *      from those after the last day and from "Veckans X: dish" lines;
 *      a fixed menu with a price under every dish is recognised by that
 *      rhythm (findPricedLists).
 *
 * The only vocabulary left describes MENUS (weekday names, section words
 * like "veckans"/"soppa", "ingår", "stängt") and a few Swedish function
 * words that mark running text, never the junk around a menu.
 * ------------------------------------------------------------------ */

const IGNORE_DEFAULT: string[] = [];

const MAX_TAIL_LINES = 40;
const LEADING_WINDOW = 14;
const WEEK_WINDOW = 20;
const PRICE_WINDOW = 10;

/* ------------------------------------------------------------------ *
 * Vocabulary / regular expressions
 * ------------------------------------------------------------------ */

const BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const AFTER = String.raw`(?![\p{L}\p{N}])`;

const DAY_NAMES = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'] as const;

// Swedish (with or without å/ä/ö) plus English, since some restaurants publish in English.
const FULL_DAY = String.raw`(?:m[åa]ndag|tisdag|onsdag|torsdag|fredag|l[öo]rdag|s[öo]ndag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)`;
const DAY_TOKEN = String.raw`(?:${FULL_DAY}|m[åa]n|tis|ons|tors|fre|l[öo]r|s[öo]n|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)`;

const DAY_START_RE = new RegExp(`^(${DAY_TOKEN})${AFTER}`, 'iu');
const FULL_DAY_RE = new RegExp(`${BEFORE}${FULL_DAY}${AFTER}`, 'iu');
// "Måndag - Fredag", "Måndag & Tisdag", "Mån-Fre", "Måndag till fredag", "Monday to Friday"
const DAY_RANGE_RE = new RegExp(
  String.raw`^\s*(?:[-–—&,/+]|(?:och|till|samt|to|and)${AFTER})\s*${DAY_TOKEN}${AFTER}`,
  'iu'
);

const MONTHS =
  '(?:januari|februari|mars|april|maj|juni|juli|augusti|september|oktober|november|december|jan|feb|mar|apr|jun|jul|aug|sep|okt|nov|dec)';
const NUMERIC_DATE_RE =
  /^\(?\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*\d{2,4})?(?![\d:])\s*\)?/;
const NAMED_DATE_RE = new RegExp(String.raw`^\(?\s*(\d{1,2})\s+${MONTHS}\.?${AFTER}\s*\)?`, 'iu');
const ISO_DATE_RE = /^\(?\s*\d{4}-(\d{2})-(\d{2})(?!\d)\s*\)?/;
// "Måndag den 1 december"
const DATE_PREFIX_RE = /^den\s+(?=\d)/iu;

// Opening hours / "kl 11-14" / "mellan 11 och 14"
const CLOCK_RE = /(?<![\d.,:])(?:[01]?\d|2[0-3])[:.][0-5]\d(?!\d|\s?(?:kr|sek)(?![\p{L}]))/iu;
const KL_RE = /(?<![\p{L}])(?:kl|klockan)\.?\s*\d/iu;
const MELLAN_RE = /(?<![\p{L}])mellan\s+(?:kl\.?\s*|klockan\s+)?\d/iu;
const RANGE_START_RE =
  /^(?:kl\.?\s*)?\d{1,2}(?:[:.]\d{2})?\s*[-–—]\s*\d{1,2}(?:[:.]\d{2})?(?!\d)/iu;

const CONTACT_RES: RegExp[] = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/u, // e-mail
  /\[email.protected\]/iu, // Cloudflare-obfuscated e-mail
  /(?:https?:\/\/|www\.)\S+/iu, // url
  /(?<![\d/.,])(?:\+46[\s\d-]{8,}|0\d{1,3}[-\s]\d{2,3}(?:\s?\d{2}){2,3})(?!\d)/u, // Swedish phone number
  /(?<!\d)\d{3}\s?\d{2}\s+\p{Lu}\p{L}+/u, // "852 30 Sundsvall"
  /©|\(c\)\s*\d{4}/iu,
];

/*
 * Section headings ("Veckans vegetariska", "Alltid på BLOCO", "Soppa:", "HELGLUNCH").
 * A short line only counts as a heading when it STARTS with a weekly word, consists of
 * section words only, or looks like a heading (colon / caps / bold) and contains one.
 * A plain dish such as "Fisk Bordelaise" or "Lasagne med sallad" is not a heading.
 */
const WEEKLY_START_RE = new RegExp(
  `^(?:veckans|dagens|alltid|hela\\s+veckan|varje\\s+dag|denna\\s+vecka)${AFTER}`,
  'iu'
);
const SECTION_WORDS = String.raw`veckans|dagens|alltid|vegetarisk|vegetariskt|vegetariska|veg|vegan|veganskt|veganska|fisk|kött|sallad|salladsbuffé|soppa|buffé|förrätt|varmrätt|huvudrätt|efterrätt|dessert|extra|tillbehör|alternativ|alternativet|barnmeny|husman|husmanskost|lunch|helglunch|brunch|meny|lunchmeny`;
const SECTION_RE = new RegExp(`${BEFORE}(?:${SECTION_WORDS})${AFTER}`, 'iu');
const SECTION_ONLY_RE = new RegExp(
  String.raw`^(?:(?:${SECTION_WORDS}|på|och|&|rätt|rätter|the|of|week)\s*)+$`,
  'iu'
);
// "Veckans vegetariska: Halloumiburgare med pommes"
const INLINE_WEEKLY_RE = new RegExp(
  String.raw`^((?:veckans|alltid|hela\s+veckan|varje\s+dag)${AFTER}[^:]{0,30}):\s*(.+)$`,
  'iu'
);

const WEEK_RE = new RegExp(`${BEFORE}(?:vecka|v)\\.?\\s*(\\d{1,2})${AFTER}`, 'iu');

const PRICE_SRC = String.raw`(?<![\d.,/])\d{2,4}(?:[.,]\d{1,2})?\s?(?:(?:kr|sek)(?![\p{L}])|:-|,-|:–)`;
const PRICE_RE = new RegExp(PRICE_SRC, 'iu');
const PRICE_GLOBAL_RE = new RegExp(PRICE_SRC, 'giu');
const PRICE_LABEL_RE =
  /^(?:pris|lunchpris|pris per person|dagens lunch|veckans lunch|dagens|veckans|lunch|helglunch|buffé)$/iu;
const PRICE_FOOTER_RE = /^pris(?![\p{L}])/iu;
const PRICE_INFO_RE =
  /^(?:för|per|inkl|inklusive|ingår|pp|p\.p\.|\/|valfri|vegetarisk|med dryck)/iu;

const CLOSED_RE =
  /^(?:stängt|stängd|helgstängt|semesterstängt|ingen\s+(?:lunch|servering)|lunch\s+serveras\s+ej)(?![\p{L}])/iu;

const INCLUDED_START_RE = /^(?:allt\s+)?(?:inkl|inklusive|ingår|i\s+priset)(?![\p{L}])/iu;
const INCLUDED_WORD_RE = /(?<![\p{L}])(?:ingår|inklusive)(?![\p{L}])/iu;
const INKL_RE = /(?<![\p{L}])inkl(?![\p{L}])/iu;
const ACCOMPANIMENT_RE =
  /^(?:smör|bröd|kaffe|te|kaka|kakor|dessert|dryck|måltidsdryck|salladsbuffé|sallad|buffé|mjölk|vatten|läsk|frukt)(?![\p{L}])/iu;

const PROSE_WORD_RE = new RegExp(
  `${BEFORE}(?:vi|ni|du|dig|oss|er|ert|vår|vårt|våra|din|ditt|dina|era|välkomna?|erbjuder|erbjuds|hittar|fråga|gärna|kan|ska|skall|måste|vill|går|även|också|finns)${AFTER}`,
  'iu'
);

const RULE_RE = /^(?:[-*_]\s*){3,}$/;
const EMPTY_EMPHASIS_RE = /^(?:\*\*|__)+$/;
// "- Dish", "1. Dish", and symbol bullets glued to the text ("*Dish", "•Dish")
const BULLET_RE = /^(?:[-*+•·▪●○◦‣►▸✓✔]\s+|[*•·▪●○◦‣►▸✓✔](?=\p{L})|\d{1,2}[.)]\s+)/u;
const LINK_ONLY_RE = /^(?:!?\[[^\]]*\]\([^)]*\)\s*)+$/;
const BOLD_RE = /^(?:\*\*|__)[^*_]+(?:\*\*|__)$/;

const NOT_A_DISH_START_RE = /^[–—”“"«»]/u;
const QUESTION_END_RE = /\?[”"»]?$/u;
const MENU_HEADING_RE = /lunch|meny|dagens|veckans|buffé/iu;

/* ------------------------------------------------------------------ *
 * Types used internally
 * ------------------------------------------------------------------ */

type Kind =
  | 'rule' //   * * *  /  ---
  | 'nav' //    a line that only consists of a link
  | 'day' //    Måndag [date] [dish]
  | 'hours' //   opening hours, "Måndag–Fredag ..."
  | 'stop' //    phone / e-mail / url / address / clock times (or a configured stop word): the menu is over
  | 'title' //   "Vecka 44"
  | 'price' //   "Pris: 165 kr", "Dagens lunch: 129 kr"
  | 'meta' //    "Smör, bröd, kaffe", "ingår", configured ignore words
  | 'closed' //  "Stängt"
  | 'prose' //   sentences, quotes, questions
  | 'noise'
  | 'label' //   short heading-like line ("Veckans fisk:")
  | 'weak' //    very short line that may be a dish
  | 'dish';

type DayMatch =
  | { type: 'range' }
  | { type: 'nav' }
  | { type: 'header'; index: number; date: string | null; rest: string };

interface Classified {
  kind: Kind;
  /** label that opens a menu sub-section */
  section: boolean;
  /** explicit "Pris: ..." footer line */
  footer: boolean;
  day?: Extract<DayMatch, { type: 'header' }>;
  /** "Veckans fisk: Torsk" -> the dish written after the section label */
  inline?: string;
}

interface Line extends Classified {
  i: number;
  text: string;
  heading: boolean;
}

interface Flags {
  heading: boolean;
  bold: boolean;
  linkOnly: boolean;
  rule: boolean;
}

interface Ctx {
  ignoreRe: RegExp | null;
  stopRe: RegExp;
}

interface Section {
  dishes: ParsedDish[];
  closed: boolean;
  extras: ParsedExtra[];
  end: number;
}

interface BlockResult {
  days: ParsedDay[];
  extras: ParsedExtra[];
  first: number;
  end: number;
  dishCount: number;
  closedCount: number;
}

/* ------------------------------------------------------------------ *
 * Public API
 * ------------------------------------------------------------------ */

export async function parseMenu(text: string): Promise<ParsedMenu> {
  const [ignore, stop] = await Promise.all([
    readConfiguredList('ignored-metadata'),
    readConfiguredList('menu-stop-words'),
  ]);

  return parseMenuText(text, { ignore: ignore ?? IGNORE_DEFAULT, stop });
}

/** Pure version without database access (easy to unit test). */
export function parseMenuText(text: string, options: ParseMenuOptions = {}): ParsedMenu {
  const ctx: Ctx = {
    ignoreRe: buildWordMatcher(options.ignore ?? []),
    stopRe: buildWordMatcher(options.stop ?? []) ?? /(?!)/u,
  };

  const lines = toLines(text, ctx);
  const candidates = buildBlocks(lines)
    .map((headers) => extractBlock(lines, headers, ctx))
    .filter((block) => block.dishCount > 0 || block.closedCount >= 2);

  const best = pickBest(candidates);
  const pricedLists = findPricedLists(lines);

  if (!best) {
    const biggest = pricedLists.toSorted((a, b) => b.dishes.length - a.dishes.length)[0];
    const dishes = biggest?.dishes ?? findUndatedDishes(lines);
    return {
      days: dishes.length > 0 ? [{ day: null, date: null, dishes }] : [],
      extras: [],
      raw: text,
    };
  }

  const week = findWeek(lines, best.first);
  const price = findPrice(lines, best.first, best.end);
  // a fixed priced menu next to the weekly one ("always on the menu") is a weekly special
  const fixedMenus = pricedLists
    .filter((list) => list.to < best.first || list.from > best.end)
    .map(({ label, dishes }) => ({ label, dishes }));

  return {
    // a weekday with neither dishes nor a "closed" notice (e.g. only a PDF link) is not useful
    days: best.days.filter((day) => day.dishes.length > 0 || day.closed),
    extras: mergeExtras([...fixedMenus, ...readLeadingExtras(lines, best.first), ...best.extras]),
    ...(week ? { week } : {}),
    ...(price ? { price } : {}),
    raw: text,
  };
}

async function readConfiguredList(key: string): Promise<string[] | undefined> {
  try {
    const configuration = await getConfiguration(key);
    const value: unknown = configuration?.value;

    return Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? (value as string[])
      : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ *
 * Step 1: text -> classified lines
 * ------------------------------------------------------------------ */

function toLines(text: string, ctx: Ctx): Line[] {
  const lines: Line[] = [];

  for (const rawLine of normalizeText(text).split('\n')) {
    const trimmed = rawLine.trim();

    if (!trimmed || EMPTY_EMPHASIS_RE.test(trimmed)) {
      continue;
    }

    const rule = RULE_RE.test(trimmed);
    const heading = /^#{1,6}\s/.test(trimmed);
    const body = trimmed.replace(/^#{1,6}\s+/, '').replace(BULLET_RE, '');
    const linkOnly = LINK_ONLY_RE.test(body);
    const bold = BOLD_RE.test(body);
    const clean = stripMarkdown(body);

    if (!rule && !clean) {
      continue;
    }

    const info = classify(rule ? trimmed : clean, { heading, bold, linkOnly, rule }, ctx);

    lines.push({ i: lines.length, text: clean, heading, ...info });
  }

  return lines;
}

function classify(text: string, flags: Flags, ctx: Ctx): Classified {
  if (flags.rule) {
    return plain('rule');
  }

  if (flags.linkOnly) {
    return plain('nav');
  }

  const day = matchDay(text);

  if (day?.type === 'nav') {
    return plain('nav');
  }

  if (day?.type === 'range') {
    return plain('hours');
  }

  if (day?.type === 'header') {
    return isHoursRest(day.rest) ? plain('hours') : { ...plain('day'), day };
  }

  if (isStopLine(text, ctx)) {
    return plain('stop');
  }

  if (isWeekTitle(text)) {
    return plain('title');
  }

  if (isPriceLine(text)) {
    return { ...plain('price'), footer: PRICE_FOOTER_RE.test(text) };
  }

  // Running text is checked before the configurable ignore list: an ignore word must never
  // turn a sentence (which marks the end of a menu) into a skippable line.
  if (NOT_A_DISH_START_RE.test(text) || QUESTION_END_RE.test(text) || isProse(text)) {
    return plain('prose');
  }

  if (ctx.ignoreRe?.test(text) || isIncludedNote(text)) {
    return plain('meta');
  }

  if (CLOSED_RE.test(text)) {
    return plain('closed');
  }

  const inline = INLINE_WEEKLY_RE.exec(text);

  if (inline?.[1] && inline[2] && /\p{L}{3}/u.test(inline[2])) {
    return { ...plain('label'), section: true, inline: inline[2] };
  }

  const label = labelInfo(text, flags);

  if (label) {
    return { ...plain('label'), section: label.section };
  }

  const bare = tidy(text.replace(PRICE_GLOBAL_RE, ' '));

  if (!/\p{L}{3}/u.test(bare)) {
    return plain('noise');
  }

  return plain(isWeak(bare, text) ? 'weak' : 'dish');
}

function plain(kind: Kind): Classified {
  return { kind, section: false, footer: false };
}

function matchDay(text: string): DayMatch | null {
  const match = DAY_START_RE.exec(text);
  const token = match?.[1];

  if (!token) {
    return null;
  }

  const after = text.slice(token.length);

  if (DAY_RANGE_RE.test(after)) {
    return { type: 'range' };
  }

  // Abbreviations ("Mån", "Tis") only count when followed by "." / ":" / a date,
  // otherwise a plain word like "Ons" would be taken for a header.
  if (token.length <= 4 && !/^(?:[.:]|\s+\d)/.test(after)) {
    return null;
  }

  let rest = after.replace(/^[\s:.,–—-]+/, '').replace(DATE_PREFIX_RE, '');
  let date: string | null = null;

  const dateMatch = matchDate(rest);

  if (dateMatch) {
    date = dateMatch.date;
    rest = rest.slice(dateMatch.length);
  }

  rest = rest.replace(/^[\s:.,–—|)-]+/, '').trim();

  // "Måndag Tisdag Onsdag ..." is a tab bar, not a header
  if (FULL_DAY_RE.test(rest)) {
    return { type: 'nav' };
  }

  return { type: 'header', index: dayIndex(token), date, rest };
}

function matchDate(rest: string): { date: string; length: number } | null {
  const iso = ISO_DATE_RE.exec(rest);

  if (iso) {
    return { date: iso[0].replace(/[()]/g, '').trim(), length: iso[0].length };
  }

  const numeric = NUMERIC_DATE_RE.exec(rest);

  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);

    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return { date: numeric[0].replace(/[()]/g, '').trim(), length: numeric[0].length };
    }
  }

  const named = NAMED_DATE_RE.exec(rest);

  if (named) {
    const day = Number(named[1]);

    if (day >= 1 && day <= 31) {
      return { date: named[0].replace(/[()]/g, '').trim(), length: named[0].length };
    }
  }

  return null;
}

function dayIndex(token: string): number {
  const t = token.toLowerCase();

  if (/^(?:mån|man|mon)/u.test(t)) return 0;
  if (/^(?:tis|tue)/u.test(t)) return 1;
  if (/^(?:ons|wed)/u.test(t)) return 2;
  if (/^(?:tor|thu)/u.test(t)) return 3;
  if (/^(?:fre|fri)/u.test(t)) return 4;
  if (/^(?:lör|lor|sat)/u.test(t)) return 5;

  return 6;
}

function isHoursLine(text: string): boolean {
  return CLOCK_RE.test(text) || KL_RE.test(text) || MELLAN_RE.test(text);
}

function isHoursRest(rest: string): boolean {
  return isHoursLine(rest) || RANGE_START_RE.test(rest);
}

function isStopLine(text: string, ctx: Ctx): boolean {
  return isHoursLine(text) || CONTACT_RES.some((re) => re.test(text)) || ctx.stopRe.test(text);
}

function weekOf(text: string): number | undefined {
  const week = Number(WEEK_RE.exec(text)?.[1]);

  return week >= 1 && week <= 53 ? week : undefined;
}

function isWeekTitle(text: string): boolean {
  return weekOf(text) !== undefined && wordCount(text) <= 10 && !text.includes(',');
}

function isPriceLine(text: string): boolean {
  const match = PRICE_RE.exec(text);

  if (!match) {
    return false;
  }

  const before = trimSeparators(text.slice(0, match.index));
  const after = trimSeparators(text.slice(match.index + match[0].length));

  // "128 kr"  /  "139:- För valfri lunch inkl. ..."
  if (!before) {
    return !after || PRICE_INFO_RE.test(after);
  }

  // "Pris: 165 kr"  /  "Dagens lunch: 129 kr"
  if (after && !PRICE_INFO_RE.test(after)) {
    return false;
  }

  return PRICE_LABEL_RE.test(before) || PRICE_FOOTER_RE.test(before);
}

function isIncludedNote(text: string): boolean {
  if (INCLUDED_START_RE.test(text) || INCLUDED_WORD_RE.test(text)) {
    return true;
  }

  const hits = (parts: string[]) => parts.filter((part) => ACCOMPANIMENT_RE.test(part)).length;

  if (INKL_RE.test(text) && hits(text.split(/[\s,/&+]+/)) >= 2) {
    return true;
  }

  // "Smör, bröd, salladsbuffé, kaffe, kaka/dessert"
  const items = text
    .split(/\s*(?:[,/&+]|\soch\s)\s*/iu)
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    items.length >= 3 &&
    items.every((item) => wordCount(item) <= 2) &&
    hits(items) >= 3 &&
    hits(items) >= items.length / 2
  );
}

function isProse(text: string): boolean {
  const words = wordCount(text);

  if (text.length > 260 || words > 30) {
    return true;
  }

  // two sentences: "Vi har öppet. Välkommen!" (but not the abbreviation in "Inkl. Salladsbuffé")
  if (
    /(?<![\p{L}])(?!(?:inkl|exkl|ca|kl|bl\.a|t\.ex|st|tel|resp)\.)\p{L}+[.!?]\s+\p{Lu}/iu.test(text)
  ) {
    return true;
  }

  return words >= 3 && PROSE_WORD_RE.test(text);
}

function labelInfo(text: string, flags: Flags): { section: boolean } | null {
  const words = wordCount(text);

  if (words > 4 || text.length > 40) {
    return null;
  }

  if (/[,;]/.test(text) || /:\s*\S/.test(text) || text.endsWith('.')) {
    return null;
  }

  const upper = isUpper(text);
  const shaped = flags.heading || flags.bold || text.endsWith(':') || upper;
  const bare = text.replace(/[\s:!.]+$/u, '');
  const section =
    WEEKLY_START_RE.test(bare) || SECTION_ONLY_RE.test(bare) || (shaped && SECTION_RE.test(bare));

  return shaped || section ? { section } : null;
}

function isUpper(text: string): boolean {
  return text === text.toUpperCase() && /\p{L}{2}/u.test(text);
}

function isWeak(bare: string, original: string): boolean {
  return wordCount(bare) <= 2 && bare.length < 16 && !/[,&]/.test(bare) && !PRICE_RE.test(original);
}

/* ------------------------------------------------------------------ *
 * Step 2: day headers -> blocks
 * ------------------------------------------------------------------ */

function buildBlocks(lines: Line[]): number[][] {
  const blocks: number[][] = [];
  let current: number[] = [];
  let previous: Line | undefined;

  for (const line of lines) {
    if (line.kind !== 'day' || !line.day) {
      continue;
    }

    if (previous?.day && current.length > 0) {
      const inOrder = line.day.index > previous.day.index;

      if (!inOrder || hasBarrier(lines, previous.i, line.i)) {
        blocks.push(current);
        current = [];
      }
    }

    current.push(line.i);
    previous = line;
  }

  if (current.length > 0) {
    blocks.push(current);
  }

  return blocks;
}

/** Contact info, opening hours or a "Vecka 45" title between two headers means a different part of the page. */
function hasBarrier(lines: Line[], from: number, to: number): boolean {
  for (let k = from + 1; k < to; k++) {
    const kind = lines[k]?.kind;

    if (kind === 'stop' || kind === 'hours' || kind === 'title') {
      return true;
    }
  }

  return false;
}

function pickBest(blocks: BlockResult[]): BlockResult | undefined {
  let best: BlockResult | undefined;

  for (const block of blocks) {
    if (
      !best ||
      block.dishCount > best.dishCount ||
      (block.dishCount === best.dishCount && block.days.length > best.days.length)
    ) {
      best = block;
    }
  }

  return best;
}

/* ------------------------------------------------------------------ *
 * Step 3: read the days of one block
 * ------------------------------------------------------------------ */

function extractBlock(lines: Line[], headers: number[], ctx: Ctx): BlockResult {
  const days: ParsedDay[] = [];
  const extras: ParsedExtra[] = [];
  const inlineOf = (index: number) => {
    const rest = lines[index]?.day?.rest;
    return rest ? makeLine(rest, ctx) : undefined;
  };

  // Every day but the last one is bounded by the next header ...
  const sections = headers
    .slice(0, -1)
    .map((index, k) => readBounded(lines, index + 1, headers[k + 1]!, inlineOf(index)));

  // ... and those days tell us how big a day is on this page. The last day may not have more
  // dishes than the biggest of them, so footers, buttons and other page content after the menu
  // are not mistaken for dishes, without needing a list of "stop words".
  const last = headers.at(-1) ?? 0;
  const cap = sections.length > 0 ? Math.max(1, ...sections.map((s) => s.dishes.length)) : Infinity;
  const tail = readTail(lines, last + 1, inlineOf(last), cap);
  sections.push(tail);

  headers.forEach((index, k) => {
    const header = lines[index];
    const section = sections[k];

    if (!header?.day || !section) {
      return;
    }

    extras.push(...section.extras);

    // "Lördag: Stängt" says nothing useful about a lunch menu
    if (section.closed && header.day.index >= 5) {
      return;
    }

    days.push({
      day: DAY_NAMES[header.day.index] ?? null,
      date: header.day.date,
      dishes: section.dishes,
      ...(section.closed ? { closed: true } : {}),
    });
  });

  return {
    days,
    extras,
    first: headers[0] ?? 0,
    end: tail.end,
    dishCount: days.reduce((sum, day) => sum + day.dishes.length, 0),
    closedCount: days.filter((day) => day.closed).length,
  };
}

function makeLine(text: string, ctx: Ctx): Line {
  const clean = stripMarkdown(text);

  return {
    i: -1,
    text: clean,
    heading: false,
    ...classify(clean, { heading: false, bold: false, linkOnly: false, rule: false }, ctx),
  };
}

/** A day that is followed by another header: everything in between belongs to it. */
function readBounded(lines: Line[], from: number, to: number, inline?: Line): Section {
  const dishes: ParsedDish[] = [];
  const extras: ParsedExtra[] = [];
  let closed = false;
  const items: Line[] = inline ? [inline] : [];

  for (let j = from; j < to; j++) {
    const line = lines[j];

    if (line) {
      items.push(line);
    }
  }

  const lone: Line[] = [];

  for (let k = 0; k < items.length; k++) {
    const line = items[k]!;

    if (line.kind === 'closed') {
      closed = true;
    } else if (line.inline) {
      // "Veckans vegetariska: ..." between two days is still a weekly special
      addExtra(extras, line.text, line.inline);
    } else if (isBarePrice(line) && isDishLike(items[k - 1] ?? line)) {
      attachPrice(dishes, line.text);
    } else if (isLoneSectionWord(line, items[k + 1])) {
      lone.push(line);
    } else if (isDishLike(line)) {
      const description = items[k + 1];

      if (isTitleOf(line, description)) {
        pushDish(dishes, `${labelText(line.text)}: ${description.text}`);
        k++;
      } else {
        pushDish(dishes, line.text);
      }
    }
  }

  // "Brunch" alone under Saturday is the dish; "Vegetarisk" under a real dish is just a tag
  if (dishes.length === 0) {
    lone.forEach((line) => pushDish(dishes, line.text));
  }

  return { dishes, closed: closed && dishes.length === 0, extras, end: to };
}

/** "129 kr" (or "125kr/135kr") alone on its line, nothing else: the price of the dish above. */
function isBarePrice(line: Line): boolean {
  return (
    line.kind === 'price' &&
    /^\d{2,4}(?:[.,]\d{1,2})?\s?(?:kr|sek|:-|,-|:–)(?:\s*\/\s*\d{2,4}(?:[.,]\d{1,2})?\s?(?:kr|sek|:-|,-|:–)?)?$/iu.test(
      line.text
    )
  );
}

/** "Köttbullar" + "129 kr" on the next line: the price belongs to the dish above. */
function attachPrice(dishes: ParsedDish[], text: string) {
  const dish = dishes.at(-1);
  const price = extractPrice(text);

  if (dish && price && !dish.price) {
    dish.price = price;
  }
}

/**
 * "CAESARSALLAD!" followed by "Serranoskinka, Nam Jim, roman, ..." is one dish:
 * a shouted (or "!"-ended) title and an ingredient list below it.
 */
function isTitleOf(line: Line, next: Line | undefined): next is Line {
  if (!next || next.kind !== 'dish' || line.section || line.kind !== 'label') {
    return false;
  }

  const titled = isUpper(line.text) || /!$/u.test(line.text);
  const describes = next.text.includes(',') || /^\p{Ll}/u.test(next.text);

  return titled && describes && wordCount(line.text) <= 3;
}

function addExtra(extras: ParsedExtra[], label: string, dishText: string): ParsedExtra {
  const name = labelText(label.replace(/:.*$/u, ''));
  let extra = extras.find((existing) => existing.label.toLowerCase() === name.toLowerCase());

  if (!extra) {
    extra = { label: name, dishes: [] };
    extras.push(extra);
  }

  if (dishText) {
    pushDish(extra.dishes, dishText);
  }

  return extra;
}

function isDishLike(line: Line): boolean {
  switch (line.kind) {
    case 'dish':
    case 'weak':
      return true;
    case 'label':
      return !line.section && !line.heading;
    default:
      return false;
  }
}

/**
 * "Fisk" or "Brunch" on its own under a day, with no dish below it, is the dish itself.
 * Only a section word that looks like a heading ("Soppa:", "HELGLUNCH") or has dishes under it
 * is treated as a heading.
 */
function isLoneSectionWord(line: Line, next: Line | undefined): boolean {
  return (
    line.kind === 'label' &&
    line.section &&
    !line.inline &&
    !isHeadingLike(line) &&
    !(next && isDishLike(next))
  );
}

/** "VECKANS SALLAD", "Soppa:", "Veckans fisk", "Alltid på BLOCO", a markdown heading. */
function isHeadingLike(line: Line): boolean {
  return (
    line.heading || line.text.endsWith(':') || isUpper(line.text) || WEEKLY_START_RE.test(line.text)
  );
}

/** Running text under a heading: a sentence, or a long contact/booking blurb. */
function isRunningText(line: Line | undefined): boolean {
  return line?.kind === 'prose' || (line?.kind === 'stop' && wordCount(line.text) >= 6);
}

/**
 * The last day has no following header, so this is where a menu "ends".
 * Everything after the real menu (booking, contact, VIP menus, footers...)
 * would otherwise end up on that day.
 */
function readTail(lines: Line[], from: number, inline?: Line, cap = Infinity): Section {
  const dishes: ParsedDish[] = [];
  const extras: ParsedExtra[] = [];
  let group: ParsedExtra | undefined;
  let closed = false;
  let misses = 0;
  let lastAccepted = from - 1;
  let end = from - 1;

  /** Where the next dish goes, or undefined when the day already has as many dishes as any other day. */
  const target = () => (group ? group.dishes : dishes.length < cap ? dishes : undefined);

  if (inline?.kind === 'closed') {
    closed = true;
  } else if (inline && isDishLike(inline)) {
    pushDish(dishes, inline.text);
  }

  for (let j = from; j < lines.length && j - from < MAX_TAIL_LINES; j++) {
    const line = lines[j];

    if (!line) {
      break;
    }

    // Hard end: contact / booking / hours / next header / next week
    if (
      line.kind === 'stop' ||
      line.kind === 'hours' ||
      line.kind === 'day' ||
      line.kind === 'title'
    ) {
      break;
    }

    end = j;

    if (line.kind === 'rule') {
      if (dishes.length > 0 || closed || group) {
        break;
      }

      continue;
    }

    if (line.kind === 'price') {
      // "Pris: 165 kr" after the dishes is the footer of the menu
      if (line.footer && (dishes.length > 0 || group)) {
        break;
      }

      if (isBarePrice(line) && lastAccepted === j - 1) {
        attachPrice(group ? group.dishes : dishes, line.text);
      }

      continue;
    }

    if (line.kind === 'closed') {
      closed = true;
      lastAccepted = j;
      misses = 0;
      continue;
    }

    if (line.kind === 'label') {
      const next = lines[j + 1];

      if (line.inline) {
        // a self-contained "Veckans fisk: Torsk" line; it does not open a group for the lines below
        addExtra(extras, line.text, line.inline);
        group = undefined;
        lastAccepted = j;
        misses = 0;
        continue;
      }

      if (isLoneSectionWord(line, next)) {
        const list = target();

        if (list && list.length === 0) {
          pushDish(list, line.text);
          lastAccepted = j;
          misses = 0;
        } else if (++misses >= 2) {
          break;
        }

        continue;
      }

      // Once the day is full, only something shaped like a heading ("VECKANS SALLAD",
      // "Alltid på ...", "Soppa:") can start a weekly section; a plain "Vegetarisk" tag cannot.
      const dayFull = !group && dishes.length >= cap;
      const opensGroup =
        (line.section && (!dayFull || isHeadingLike(line))) ||
        (line.heading && next?.kind === 'dish');

      if (opensGroup) {
        group = addExtra(extras, line.text, '');
        lastAccepted = j;
        misses = 0;
        continue;
      }

      // a heading with no dishes below it, or with running text below it
      // ("KOMMANDE NÖJEN" + "Här hittar ni ..."), starts something else on the page
      if (line.heading || isRunningText(next)) {
        break;
      }

      const list = target();

      if (list && isTitleOf(line, next)) {
        pushDish(list, `${labelText(line.text)}: ${next.text}`);
        j++;
        end = j;
        lastAccepted = j;
        misses = 0;
        continue;
      }
    }

    const adjacent = lastAccepted === j - 1;
    const list = target();
    const dishLike =
      line.kind === 'dish' || ((line.kind === 'weak' || line.kind === 'label') && adjacent);

    if (list && dishLike) {
      pushDish(list, line.text);
      lastAccepted = j;
      misses = 0;
      continue;
    }

    misses++;

    if (misses >= 2) {
      break;
    }
  }

  return {
    dishes,
    closed: closed && dishes.length === 0,
    extras: extras.filter((extra) => extra.dishes.length > 0),
    end,
  };
}

/**
 * "Veckans sallad / fisk / vegetariska" placed above the first weekday.
 *
 * Only the part of the page right above the menu counts: we start after the nearest opening
 * hours, week title, running text, nav link or rule. Inside it, a section heading collects the
 * dish lines below it. A short one/two-word line is only accepted as the single dish of a
 * section; a run of them ("Middagsmeny", "Catering", "Afterwork", ...) is a navigation menu.
 */
function readLeadingExtras(lines: Line[], first: number): ParsedExtra[] {
  const barrier: Kind[] = ['stop', 'hours', 'title', 'prose', 'nav', 'rule', 'day'];
  let start = Math.max(0, first - LEADING_WINDOW);

  for (let j = first - 1; j >= start; j--) {
    if (barrier.includes(lines[j]?.kind ?? 'rule')) {
      start = j + 1;
      break;
    }
  }

  const extras: ParsedExtra[] = [];
  let group: ParsedExtra | undefined;
  let labelAt = -1;

  for (let j = start; j < first; j++) {
    const line = lines[j]!;

    if (line.kind === 'label' && line.section) {
      // "Dagens lunch" / "Lunchmeny" right above the days is the title of the menu itself,
      // not a weekly special; it collects nothing.
      const title = !line.inline && /lunch|meny/iu.test(line.text);
      labelAt = j;
      group = undefined;

      if (!title) {
        group = { label: labelText(line.text.replace(/:.*$/u, '')), dishes: [] };
        extras.push(group);

        if (line.inline) {
          pushDish(group.dishes, line.inline);
        }
      }

      continue;
    }

    if (!group) {
      continue;
    }

    if (line.kind === 'dish') {
      pushDish(group.dishes, line.text);
    } else if (line.kind === 'weak' || line.kind === 'label') {
      const next = lines[j + 1];
      const single = j === labelAt + 1 && (j + 1 === first || next?.section === true);

      if (single) {
        pushDish(group.dishes, line.text);
      }
    }
  }

  return extras.filter((extra) => extra.dishes.length > 0);
}

/**
 * A fixed menu where every dish is followed by its own price line, often with a description:
 *
 *   Hemlagad Lasagne
 *   125kr
 *   serveras med sallad
 *
 * Recognised by that rhythm (a bare price every 2-3 lines, at least three times in a row),
 * not by any words. Returns each such list with the nearest "...lunch/meny..." heading above it.
 */
function findPricedLists(
  lines: Line[]
): { label: string; dishes: ParsedDish[]; from: number; to: number }[] {
  const lists: { label: string; dishes: ParsedDish[]; from: number; to: number }[] = [];
  let run: { dishes: ParsedDish[]; from: number; to: number } | undefined;

  const flush = () => {
    if (run && run.dishes.length >= 3) {
      lists.push({ label: pricedListLabel(lines, run.from), ...run });
    }
    run = undefined;
  };

  for (let p = 1; p < lines.length; p++) {
    const price = lines[p]!;
    const name = lines[p - 1]!;

    // the name may look like a heading ("Dagens sallader/räkor"); the price below makes it a dish
    if (!isBarePrice(price) || !['dish', 'weak', 'label'].includes(name.kind)) {
      continue;
    }

    if (run && p - 1 - run.to > 2) {
      flush();
    }

    const after = lines[p + 1];
    const hasDescription =
      after !== undefined &&
      ['dish', 'weak', 'prose', 'label'].includes(after.kind) &&
      !(lines[p + 2] && isBarePrice(lines[p + 2]!));
    const dish = parseDish(name.text);

    if (!dish) {
      continue;
    }

    const priced: ParsedDish = { ...dish, price: extractPrice(price.text) };

    if (hasDescription) {
      priced.description = tidy(after.text);
    }

    run ??= { dishes: [], from: p - 1, to: p };
    run.dishes.push(priced);
    run.to = hasDescription ? p + 1 : p;
  }

  flush();

  return lists;
}

function pricedListLabel(lines: Line[], from: number): string {
  for (let j = from - 1; j >= 0 && from - j <= 6; j--) {
    const line = lines[j]!;

    if (
      line.kind !== 'hours' &&
      !line.text.includes(',') &&
      wordCount(line.text) <= 6 &&
      MENU_HEADING_RE.test(line.text)
    ) {
      return labelText(line.text);
    }
  }

  return 'Meny';
}

/* ------------------------------------------------------------------ *
 * Week / price / fallback
 * ------------------------------------------------------------------ */

function findWeek(lines: Line[], first: number): number | undefined {
  for (let j = first; j >= 0 && first - j <= WEEK_WINDOW; j--) {
    const week = weekOf(lines[j]?.text ?? '');

    if (week) {
      return week;
    }
  }

  return undefined;
}

/**
 * The general lunch price near the menu. Explicit price lines ("Pris: 165 kr", "139:- för valfri
 * lunch") win; otherwise a price at the end of an "Inkl. salladsbuffé, kaffe ... 135:-" note.
 */
function findPrice(lines: Line[], first: number, end: number): string | undefined {
  const from = Math.max(0, first - PRICE_WINDOW);
  const to = Math.min(lines.length - 1, end + PRICE_WINDOW);
  const window = lines.slice(from, to + 1);

  const explicit = window.find(
    (line) =>
      // a bare "125 kr" right under a dish is that dish's price, not the lunch price
      (line.kind === 'price' && !(isBarePrice(line) && isDishLike(lines[line.i - 1] ?? line))) ||
      (line.kind === 'hours' && /(?<![\p{L}])pris/iu.test(line.text))
  );
  const included = window.find((line) => line.kind === 'meta' && isIncludedNote(line.text));

  for (const line of [explicit, included]) {
    const price = line && extractPrice(line.text);

    if (price) {
      return price;
    }
  }

  return undefined;
}

/** Merge "Veckans sallad" groups that appear more than once (above and below the days). */
function mergeExtras(extras: ParsedExtra[]): ParsedExtra[] {
  const merged: ParsedExtra[] = [];

  for (const extra of extras) {
    const target = addExtra(merged, extra.label, '');

    for (const dish of extra.dishes) {
      if (!target.dishes.some((d) => d.name.toLowerCase() === dish.name.toLowerCase())) {
        target.dishes.push(dish);
      }
    }
  }

  return merged.filter((extra) => extra.dishes.length > 0);
}

/** No weekdays on the page: pick the densest run of dish lines (under a "lunch"/"meny" heading if possible). */
function findUndatedDishes(lines: Line[]): ParsedDish[] {
  let best: { dishes: ParsedDish[]; score: number } | undefined;
  let run: ParsedDish[] = [];
  let runUnderHeading = false;
  let pendingHeading = false;

  const flush = () => {
    const score = run.length + (runUnderHeading ? 3 : 0);

    if (
      (run.length >= 2 || (runUnderHeading && run.length >= 1)) &&
      (!best || score > best.score)
    ) {
      best = { dishes: run, score };
    }

    run = [];
    runUnderHeading = false;
  };

  for (const line of lines) {
    switch (line.kind) {
      case 'dish': {
        const dish = parseDish(line.text);

        if (dish) {
          if (run.length === 0) {
            runUnderHeading = pendingHeading;
          }

          run.push(dish);
        }

        break;
      }
      case 'price':
      case 'meta':
      case 'weak':
      case 'noise':
        break;
      case 'label':
        flush();
        pendingHeading = MENU_HEADING_RE.test(line.text);
        break;
      default:
        flush();
        pendingHeading = false;
    }
  }

  flush();

  return best?.dishes ?? [];
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function parseDish(text: string): ParsedDish | null {
  const price = extractPrice(text);
  const name = tidy(text.replace(PRICE_GLOBAL_RE, ' '));

  if (!/\p{L}{2}/u.test(name)) {
    return null;
  }

  return price ? { name, price } : { name };
}

function pushDish(list: ParsedDish[], text: string) {
  const dish = parseDish(text);

  if (dish && !list.some((existing) => existing.name.toLowerCase() === dish.name.toLowerCase())) {
    list.push(dish);
  }
}

/** "139:-", "139,-", "139 SEK", "139kr" -> "139 kr"; "125kr/135kr" -> "125/135 kr" */
function extractPrice(text: string): string | undefined {
  const match = PRICE_RE.exec(text);
  const amount = match?.[0].match(/^\d+(?:[.,]\d{1,2})?/)?.[0];

  if (!match || !amount) {
    return undefined;
  }

  const rest = text.slice(match.index + match[0].length);
  const alternative = /^\s*\/\s*(\d{2,4}(?:[.,]\d{1,2})?)\s?(?:kr|sek|:-|,-)?(?![\p{L}\d])/iu.exec(
    rest
  )?.[1];

  return alternative ? `${amount}/${alternative} kr` : `${amount} kr`;
}

/** "VECKANS SALLAD:" -> "Veckans sallad", "VECKANS vegetariska" -> "Veckans vegetariska" */
function labelText(text: string): string {
  const clean = text.replace(/[\s:!.-]+$/u, '').trim();
  const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

  if (isUpper(clean)) {
    return capitalize(clean);
  }

  const [first = '', ...rest] = clean.split(' ');

  return isUpper(first) && first.length > 1 ? [capitalize(first), ...rest].join(' ') : clean;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function tidy(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,(?=\p{L})/gu, ', ')
    .replace(/^[\s\-–—:|,;.•·=*]+|[\s\-–—:|,;.!=*]+$/gu, '')
    .trim();
}

function trimSeparators(text: string): string {
  return text.replace(/^[\s:–—\-|,.=]+|[\s:–—\-|,.=]+$/gu, '');
}

function stripMarkdown(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/(?:\*\*|__)/g, '')
    .replace(/\\([*_#[\]()])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\u00AD|\u200B|\u200C|\u200D|\u2060|\uFEFF)/g, '')
    .replace(/[\u00A0\u2007\u202F\t]/g, ' ');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive matcher; word-like entries match at the start of a word ("bröllop" hits "bröllopsmat"). */
function buildWordMatcher(words: readonly string[]): RegExp | null {
  const parts = words
    .map((word) => word.trim())
    .filter(Boolean)
    .map((word) => {
      const body = escapeRegex(word);

      return /^[\p{L}\p{N}]/u.test(word) ? `${BEFORE}${body}` : body;
    });

  return parts.length > 0 ? new RegExp(parts.join('|'), 'iu') : null;
}
