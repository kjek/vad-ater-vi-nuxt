import type { LunchMenu, WeekMenu, WeeklySpecial } from '~/types/lunch-menu';
import type Scraper from '../types/scraper';
import type { CrawledPage } from './crawler';
import { fetchPage } from './crawler';
import { parseMenu, type ParsedDish, type ParsedMenu } from './parser';

/** Label used for dishes on pages that list a menu without weekdays. */
export const UNDATED_LABEL = 'Dagens lunch';

const CLOSED_TEXT = 'Stängt';

/** "Hemlagad Lasagne, serveras med sallad (125 kr)" */
const dishText = ({ name, description, price }: ParsedDish) =>
  [name, description].filter(Boolean).join(', ') + (price ? ` (${price})` : '');

const toFood = (dishes: ParsedDish[]) => dishes.map(dishText).join('\n');

/**
 * Turn the parser's result into what the database stores: one row per weekday and one
 * weekly special per section ("Veckans vegetariska", "Alltid på ..."), plus the lunch price.
 * Returns a plain `LunchMenu[]` when there are no weekly specials and no price, otherwise a
 * `WeekMenu`.
 */
export const toLunchMenu = (menu: ParsedMenu): LunchMenu[] | WeekMenu => {
  const lunchWeek: LunchMenu[] = [];
  const weeklySpecials: WeeklySpecial[] = [];

  for (const day of menu.days) {
    if (day.day) {
      lunchWeek.push({ day: day.day, food: day.closed ? CLOSED_TEXT : toFood(day.dishes) });
    } else if (day.dishes.length > 0) {
      weeklySpecials.push({ type: UNDATED_LABEL, food: toFood(day.dishes) });
    }
  }

  for (const extra of menu.extras ?? []) {
    // WeeklySpecial is unique per (restaurant, type)
    const existing = weeklySpecials.find((special) => special.type === extra.label);
    const food = toFood(extra.dishes);

    if (existing) {
      existing.food = `${existing.food}\n${food}`;
    } else if (food) {
      weeklySpecials.push({ type: extra.label, food });
    }
  }

  if (weeklySpecials.length === 0 && !menu.price) {
    return lunchWeek;
  }

  return { lunchWeek, weeklySpecials, ...(menu.price ? { price: menu.price } : {}) };
};

const genericWebScraper: Scraper = async (lunchUrl, debug) => {
  console.time(`Generic scraper for ${lunchUrl}`);
  let crawled: CrawledPage | undefined;

  try {
    crawled = await fetchPage(lunchUrl);

    const menu = toLunchMenu(await parseMenu(crawled.visibleText));

    if (debug) {
      console.log('[SCRAPER DEBUG] Lunch menu:', menu);
    }

    return menu;
  } catch (error) {
    console.error(`[ERROR]: ${error}`);
  } finally {
    await crawled?.browser.close().catch(() => undefined);
    console.timeEnd(`Generic scraper for ${lunchUrl}`);
  }
};

export default genericWebScraper;
