import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMenu, parseMenuText, type ParsedMenu } from '../../server/scrapers/parser';

const { getConfiguration } = vi.hoisted(() => ({ getConfiguration: vi.fn() }));

vi.mock('~~/server/helpers/admin-db-helper', () => ({ getConfiguration }));

/** Visible text of real lunch pages, captured the same way crawler.ts does (body innerText). */
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/menus/${name}.txt`, import.meta.url), 'utf8');

const WEEKDAYS = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag'];

const dayNames = (menu: ParsedMenu) => menu.days.map((day) => day.day);
const dishes = (menu: ParsedMenu, day: string) =>
  menu.days.find((d) => d.day === day)?.dishes.map((dish) => dish.name);
const extras = (menu: ParsedMenu) =>
  (menu.extras ?? []).map((extra) => ({
    label: extra.label,
    dishes: extra.dishes.map((dish) => dish.name),
  }));

/** Join lines so the synthetic pages below read like the real ones. */
const page = (...lines: string[]) => lines.join('\n');

/* ------------------------------------------------------------------ *
 * Real pages
 * ------------------------------------------------------------------ */

describe('parseMenuText: real restaurant pages', () => {
  it('Augustas: weekly specials above the days, ignores the V.I.P menu and its price', () => {
    const menu = parseMenuText(fixture('augustas'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Måndag')).toEqual([
      'Boeuf Bourgogne av högrev med champinjoner, rökt sidfläsk, syltlök, kokt potatis, saltgurka, svartvinbärsgelé',
    ]);
    expect(dishes(menu, 'Fredag')).toEqual([
      'Kalvrostbiff, vitlökssmör, råstekt potatis, picklade grönsaker',
    ]);
    expect(extras(menu)).toEqual([
      { label: 'Veckans sallad', dishes: ['Caesarsallad med kyckling och krutonger'] },
      {
        label: 'Veckans Fisk',
        dishes: [
          'Lågtempererad torsk på mormors vis gräddkokt purjolök med västerbottensost, kokt potatis',
        ],
      },
      {
        label: 'Veckans Vegetarisk',
        dishes: [
          'Mamma Augustas lasagne på anammafärs, zucchini, aubergine, ostsås, parmesanolja och tomatsallad',
        ],
      },
    ]);
    expect(menu.week).toBe(49);
    expect(menu.price).toBe('165 kr');
  });

  it('Bloco: drops the empty Saturday "HELGLUNCH" and merges dish titles with their description', () => {
    const menu = parseMenuText(fixture('bloco'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Måndag')).toEqual([
      'Fläskarré, tomatsallad, potatisgratäng, bearnaisesås',
    ]);
    expect(dishes(menu, 'Fredag')).toEqual([
      'Wallenbergare, potatispure, gröna ärtor, rårörda lingon, brynt smör',
    ]);
    expect(extras(menu)).toEqual([
      {
        label: 'Alltid på BLOCO',
        dishes: ['Caesarsallad: Serranoskinka, Nam Jim, roman, picklad lök, Caesardressing'],
      },
      { label: 'Veckans Burrito', dishes: ['Halloumi, guacamole, chipotle, tomatsalsa'] },
    ]);
    expect(menu.price).toBe('129 kr');
    expect(menu.week).toBeUndefined();
  });

  it('Bryners: several dishes per day with dates, price far below the menu', () => {
    const menu = parseMenuText(fixture('bryners'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(menu.days.map((day) => day.date)).toEqual(['30/11', '1/12', '2/12', '3/12', '4/12']);
    expect(menu.days.map((day) => day.dishes.length)).toEqual([4, 4, 4, 4, 4]);
    expect(dishes(menu, 'Tisdag')).toEqual([
      'Kycklingfilé Supreme med frästa champinjoner & röstipotatis - vinbärsgelé',
      'Stekt rågpanerad strömming med potatispuré, skirat brynt smör & lingon',
      'GI-alt * Pokebowl med quinoa, rödkål, mango, avocado, srirachamajo & räkor',
      'Veg - Aubergine med potatispuré & lingon',
    ]);
    // the take-away box (110:-) above the menu is not the lunch price
    expect(menu.price).toBe('139 kr');
    expect(menu.extras).toEqual([]);
  });

  it('E Street: uppercase days, numbered dishes, specials after Friday, stops before the events list', () => {
    const menu = parseMenuText(fixture('estreet'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Måndag')).toEqual([
      'Pannbiff serveras med stekt potatis, brunsås och rårörda lingon',
      'Ugnsbakad flundrafilé serveras med brynt smör, kokt potatis, rödbetor och hasselnötter',
    ]);
    expect(dishes(menu, 'Fredag')).toHaveLength(2);
    expect(extras(menu)).toEqual([
      {
        label: 'Veckans sallad',
        dishes: [
          'Kyckling och fetaostsallad - Kyckling, fetaost, matvete, blandsallad, avokado, vitlöksdressing, tomat, gurka, lök och krutonger',
          'Rostbiffsallad - Matvete, saltgurka, blandsallad, avokado, senapsdressing, tomat, gurka, lök, krutonger och rotsakschips',
        ],
      },
      {
        label: 'Veckans vegetariska',
        dishes: [
          'Panerad, friterad chèvreost med blandsallad, rödbetor, rostade tomater, valnötter och torkade hallon',
        ],
      },
    ]);
    expect(menu.week).toBe(49);
    expect(menu.price).toBeUndefined();
  });

  it('Innergården: "*" bullets without a space, price on the "Inkl." line, no take-away footer', () => {
    const menu = parseMenuText(fixture('innergarden'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(menu.days.map((day) => day.dishes.length)).toEqual([6, 6, 6, 6, 6]);
    expect(dishes(menu, 'Måndag')?.[0]).toBe(
      'Kycklingbröst, Honungsfrästa morötter, Dragonsås & Krispig potatis'
    );
    expect(dishes(menu, 'Fredag')?.at(-1)).toBe(
      'Sallad, Välj mellan Kycklingfilé, Kräftstjärtar, Handskalade räkor eller Fetaost'
    );
    expect(menu.days.flatMap((day) => day.dishes).some((d) => d.name.startsWith('*'))).toBe(false);
    expect(menu.week).toBe(49);
    expect(menu.price).toBe('135 kr');
  });

  it('Brandstation: every day closed ("DAGENS" / "Stängt"), price inside the opening-hours line', () => {
    const menu = parseMenuText(fixture('brandstation'));

    expect(menu.days).toEqual(
      WEEKDAYS.map((day) => ({ day, date: null, dishes: [], closed: true }))
    );
    expect(menu.extras).toEqual([]);
    expect(menu.price).toBe('128 kr');
  });

  it('Café Charm: fixed priced menu above a weekly soup schedule', () => {
    const menu = parseMenuText(fixture('cafe-charm'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(menu.days.map((day) => day.date)).toEqual([
      '23 november',
      '24 november',
      '25 november',
      '26 november',
      '27 november',
    ]);
    expect(dishes(menu, 'Måndag')).toEqual(['Kycklingsoppa med koriander (på sidan)']);
    expect(dishes(menu, 'Fredag')).toEqual(['Räksoppa med sting']);
    expect(menu.week).toBe(48);

    // the fixed menu: name, price on its own line, description below
    const [fixed, ...others] = menu.extras ?? [];
    expect(others).toEqual([]);
    expect(fixed?.label).toBe('Lunchmeny - Livli plan 1');
    expect(fixed?.dishes).toHaveLength(10);
    expect(fixed?.dishes.slice(0, 2)).toEqual([
      { name: 'Hemlagad Lasagne', price: '125 kr', description: 'serveras med sallad' },
      {
        name: 'Bakad potatis Kyckling & mango-curry',
        price: '125 kr',
        description: 'serveras med sallad',
      },
    ]);
    expect(fixed?.dishes[5]).toEqual({
      name: 'Caesarsallad',
      price: '125/135 kr',
      description: 'Välj mellan kyckling eller räkor',
    });
    expect(fixed?.dishes.at(-1)?.name).toBe('Laxsallad med avokado');

    // per-dish prices are not a general lunch price
    expect(menu.price).toBeUndefined();
  });

  it('Invito: "Veckans veg" repeated inside every day becomes one weekly special', () => {
    const menu = parseMenuText(fixture('invito'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(menu.days.map((day) => day.dishes.length)).toEqual([5, 5, 5, 5, 5]);
    expect(dishes(menu, 'Måndag')).toEqual([
      'Kalvfärsbiffar med potatismos, gräddsås, lingon & pressgurka',
      'Brödbakad alaskafilé med gräslök & mandel, brynt smör & potatispuré',
      'Baconpasta med chili & vitlök',
      'Lasagne della invito',
      'Caesarsallad med kyckling eller räkor',
    ]);
    expect(dishes(menu, 'Fredag')?.[0]).toBe(
      'Helstekt fläskfilé med bearnaisesås, rödvinssky & pommes frites'
    );
    expect(extras(menu)).toEqual([
      {
        label: 'Veckans veg',
        dishes: ['Raggmunk med stekt svamp, västerbottenostkräm & lingon'],
      },
    ]);
    // "Takeaway 120 kr" is the take-away price, not the lunch price
    expect(menu.price).toBeUndefined();
  });

  it('Q.Bar: inline weekly specials in every day, ignores tag lines and "Skriv ut veckans meny"', () => {
    const menu = parseMenuText(fixture('qbar'));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(menu.days.map((day) => day.date)).toEqual(['30/11', '1/12', '2/12', '3/12', '4/12']);
    expect(dishes(menu, 'Måndag')).toEqual([
      'Köttbullar med gräddsås, pressgurka, potatispuré & persilja',
    ]);
    expect(dishes(menu, 'Fredag')).toEqual([
      'Grillad Kycklingfilé med pommes frites, rostad tomat & grönpepparsås',
    ]);
    expect(extras(menu)).toEqual([
      {
        label: 'Veckans fisk',
        dishes: ['Fiskgratäng med västerbottenost, räkor, purjolök & dill'],
      },
      {
        label: 'Veckans veg',
        dishes: ['Vegetarisk pyttipanna med halloumi, färska örter, senapskräm med äpple & honung'],
      },
    ]);
    expect(menu.price).toBe('139 kr');
  });

  /** The ignore list configured in production must not be needed, and must not hurt. */
  const PRODUCTION_IGNORE = [
    'inkl',
    'inklusive',
    'öppettider',
    'kontakt',
    'telefon',
    'boka',
    'välkommen',
    'hotell',
    'buss',
    'kvinna',
    'bröllop',
    'www',
    '@',
    'sms',
    'personal',
    'förfrågan',
    'onödig',
    'ödmjuk',
    'uppgift',
    'resa',
    '...',
    'pris',
    'allergisk',
    'öppet',
    'maila',
    'v.i.p-lunch',
  ];

  it.each([
    'augustas',
    'bloco',
    'brandstation',
    'bryners',
    'cafe-charm',
    'estreet',
    'innergarden',
    'invito',
    'qbar',
  ])('%s: parses the same with or without the production ignore list', (name) => {
    const text = fixture(name);

    expect(parseMenuText(text, { ignore: PRODUCTION_IGNORE })).toEqual(parseMenuText(text));
  });
});

/* ------------------------------------------------------------------ *
 * Layout variations
 * ------------------------------------------------------------------ */

describe('parseMenuText: day headers', () => {
  it('reads dishes written on the same line as the day', () => {
    const menu = parseMenuText(
      page(
        'Veckans lunch',
        'Måndag: Köttbullar med potatismos',
        'Tisdag: Fiskgratäng med dill',
        'Onsdag – Pasta carbonara',
        'Torsdag | Ärtsoppa och pannkakor',
        'Fredag: Tacobuffé',
        'Kontakt: 060-12 34 56'
      )
    );

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Onsdag')).toEqual(['Pasta carbonara']);
    expect(dishes(menu, 'Torsdag')).toEqual(['Ärtsoppa och pannkakor']);
    expect(dishes(menu, 'Fredag')).toEqual(['Tacobuffé']);
  });

  it('understands abbreviated days, missing diacritics and different date formats', () => {
    const menu = parseMenuText(
      page(
        'Mån 1/12',
        'Köttbullar med gräddsås',
        'Tis. 2.12',
        'Fiskpinnar med remouladsås',
        'Onsdag den 3 december',
        'Kycklinggryta med ris',
        'Torsdag 2025-12-04',
        'Ärtsoppa med fläsk',
        'Fredag (5/12)',
        'Pizza'
      )
    );

    expect(menu.days.map((d) => [d.day, d.date])).toEqual([
      ['Måndag', '1/12'],
      ['Tisdag', '2.12'],
      ['Onsdag', '3 december'],
      ['Torsdag', '2025-12-04'],
      ['Fredag', '5/12'],
    ]);
    expect(dishes(menu, 'Onsdag')).toEqual(['Kycklinggryta med ris']);
    expect(dishes(menu, 'Fredag')).toEqual(['Pizza']);
  });

  it('accepts unaccented and English day names', () => {
    const swedish = parseMenuText(
      page('Mandag', 'Lasagne med sallad', 'Tisdag', 'Pytt i panna', 'Lordag', 'Brunch')
    );
    expect(dayNames(swedish)).toEqual(['Måndag', 'Tisdag', 'Lördag']);

    const english = parseMenuText(
      page(
        'Monday',
        'Chicken curry with rice',
        'Tuesday',
        'Fish and chips',
        'Wednesday',
        'Beef stew',
        'Thursday',
        'Pea soup and pancakes',
        'Friday',
        'Burger with fries'
      )
    );
    expect(dayNames(english)).toEqual(WEEKDAYS);
    expect(dishes(english, 'Fredag')).toEqual(['Burger with fries']);
  });

  it('ignores opening hours and tab bars that mention weekdays', () => {
    const menu = parseMenuText(
      page(
        'Måndag Tisdag Onsdag Torsdag Fredag',
        'Öppettider',
        'Måndag–Fredag 11:00–14:00',
        'Lördag 12-15',
        'Måndag',
        'Kalops med rödbetor',
        'Tisdag',
        'Laxpudding',
        'Onsdag',
        'Kycklingwok',
        'Torsdag',
        'Ärtsoppa',
        'Fredag',
        'Fläskfilé med pepparsås',
        'Söndag: Stängt'
      )
    );

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Fredag')).toEqual(['Fläskfilé med pepparsås']);
  });

  it('marks closed days', () => {
    const menu = parseMenuText(
      page(
        'Måndag',
        'Kåldolmar med gräddsås',
        'Tisdag',
        'Stängt',
        'Onsdag',
        'Stekt strömming',
        'Torsdag',
        'Ärtsoppa',
        'Fredag',
        'Ingen lunch – personalfest'
      )
    );

    expect(menu.days.find((d) => d.day === 'Tisdag')).toEqual({
      day: 'Tisdag',
      date: null,
      dishes: [],
      closed: true,
    });
    expect(menu.days.find((d) => d.day === 'Fredag')?.closed).toBe(true);
    expect(menu.days.find((d) => d.day === 'Måndag')?.closed).toBeUndefined();
  });
});

describe('parseMenuText: dishes', () => {
  it('reads bullet lists, numbered lists and per-dish prices', () => {
    const menu = parseMenuText(
      page(
        'Måndag',
        '• Köttbullar med potatismos 129:-',
        '- Vegetarisk lasagne 119 kr',
        'Tisdag',
        '1. Fiskgratäng 125 SEK',
        '2) Pasta pesto',
        'Fredag',
        '▪Pizza Margherita'
      )
    );

    expect(menu.days[0]?.dishes).toEqual([
      { name: 'Köttbullar med potatismos', price: '129 kr' },
      { name: 'Vegetarisk lasagne', price: '119 kr' },
    ]);
    expect(menu.days[1]?.dishes).toEqual([
      { name: 'Fiskgratäng', price: '125 kr' },
      { name: 'Pasta pesto' },
    ]);
    expect(dishes(menu, 'Fredag')).toEqual(['Pizza Margherita']);
  });

  it('does not treat "what is included" lines as dishes', () => {
    const menu = parseMenuText(
      page(
        'Måndag',
        'Schnitzel med kapris',
        'Smör, bröd, sallad och kaffe',
        'Tisdag',
        'Fisk Bordelaise',
        'Ingår: salladsbuffé, måltidsdryck & kaffe'
      )
    );

    expect(dishes(menu, 'Måndag')).toEqual(['Schnitzel med kapris']);
    expect(dishes(menu, 'Tisdag')).toEqual(['Fisk Bordelaise']);
  });

  it('removes duplicates of the same dish within a day', () => {
    const menu = parseMenuText(
      page('Måndag', 'Pannbiff med lök', 'PANNBIFF MED LÖK', 'Tisdag', 'Soppa')
    );

    expect(dishes(menu, 'Måndag')).toEqual(['Pannbiff med lök']);
  });
});

describe('parseMenuText: weekly specials', () => {
  it('reads "Veckans ...: dish" written on one line after the last day', () => {
    const menu = parseMenuText(
      page(
        'Måndag',
        'Fläskschnitzel',
        'Tisdag',
        'Laxfilé',
        'Onsdag',
        'Kycklinggryta',
        'Torsdag',
        'Ärtsoppa',
        'Fredag',
        'Entrecôte med bearnaise',
        'Veckans vegetariska: Halloumiburgare med pommes',
        'Veckans fisk: Torsk med äggsås'
      )
    );

    expect(dishes(menu, 'Fredag')).toEqual(['Entrecôte med bearnaise']);
    expect(extras(menu)).toEqual([
      { label: 'Veckans vegetariska', dishes: ['Halloumiburgare med pommes'] },
      { label: 'Veckans fisk', dishes: ['Torsk med äggsås'] },
    ]);
  });

  it('reads weekly specials listed above the first day', () => {
    const menu = parseMenuText(
      page(
        'Lunch vecka 12',
        'Veckans soppa',
        'Tomatsoppa med basilika',
        'Veckans sallad:',
        'Räksallad med ägg',
        'Måndag',
        'Biff Stroganoff',
        'Tisdag',
        'Fiskburgare'
      )
    );

    expect(extras(menu)).toEqual([
      { label: 'Veckans soppa', dishes: ['Tomatsoppa med basilika'] },
      { label: 'Veckans sallad', dishes: ['Räksallad med ägg'] },
    ]);
    expect(menu.week).toBe(12);
  });
});

describe('parseMenuText: price', () => {
  it.each([
    ['Pris: 125 kr', '125 kr'],
    ['Lunchpris 115:-', '115 kr'],
    ['Dagens lunch 129 SEK', '129 kr'],
    ['135,- inkl. kaffe', '135 kr'],
    ['Inkl. salladsbuffé, måltidsdryck, kaffe & kaka 142:-', '142 kr'],
  ])('finds the lunch price in "%s"', (line, price) => {
    const menu = parseMenuText(page('Måndag', 'Kåldolmar', 'Tisdag', 'Fiskgratäng', line));

    expect(menu.price).toBe(price);
    expect(dishes(menu, 'Tisdag')).toEqual(['Fiskgratäng']);
  });

  it('prefers a price stated next to the menu over prices further away', () => {
    const menu = parseMenuText(
      page(
        'Dagens lunch 129 kr',
        'Måndag',
        'Kåldolmar',
        'Tisdag',
        'Fiskgratäng',
        'Kontakt',
        'Avsmakningsmeny 795 kr'
      )
    );

    expect(menu.price).toBe('129 kr');
  });
});

describe('parseMenuText: page structure', () => {
  const week = page(
    'Måndag',
    'Köttbullar',
    'Tisdag',
    'Fiskgratäng',
    'Onsdag',
    'Kycklinggryta',
    'Torsdag',
    'Ärtsoppa',
    'Fredag',
    'Tacos'
  );

  it('reads a menu duplicated by mobile and desktop markup only once', () => {
    const menu = parseMenuText(page(week, week));

    expect(dayNames(menu)).toEqual(WEEKDAYS);
    expect(dishes(menu, 'Fredag')).toEqual(['Tacos']);
  });

  it('picks the first week when the page shows this and next week', () => {
    const menu = parseMenuText(
      page(
        'Vecka 49',
        week,
        'Vecka 50',
        'Måndag',
        'Pannkakor',
        'Tisdag',
        'Lax',
        'Onsdag',
        'Gulasch',
        'Torsdag',
        'Ärtsoppa',
        'Fredag',
        'Pizza'
      )
    );

    expect(menu.week).toBe(49);
    expect(dishes(menu, 'Måndag')).toEqual(['Köttbullar']);
    expect(dishes(menu, 'Fredag')).toEqual(['Tacos']);
  });

  it('stops the last day at contact, booking and footer content', () => {
    const menu = parseMenuText(
      page(
        week,
        'Boka bord',
        'Ring oss på 060-12 34 56',
        'Storgatan 1, 852 30 Sundsvall',
        '© 2025 Restaurangen'
      )
    );

    expect(dishes(menu, 'Fredag')).toEqual(['Tacos']);
  });

  it('stops at a heading that starts another part of the page', () => {
    const menu = parseMenuText(
      page(
        week,
        'KOMMANDE EVENEMANG',
        'Här hittar ni alla konserter och quiz vi har bokade för tillfället.'
      )
    );

    expect(dishes(menu, 'Fredag')).toEqual(['Tacos']);
    expect(menu.extras).toEqual([]);
  });

  it('falls back to an undated list of dishes when the page has no weekdays', () => {
    const menu = parseMenuText(
      page(
        'Om oss',
        'Vi är en restaurang mitt i stan där du alltid kan äta gott.',
        'Dagens lunch',
        'Pannbiff med lök och potatis',
        'Vegetarisk gryta med ris',
        'Pris: 120 kr',
        'Kontakt'
      )
    );

    expect(menu.days).toEqual([
      {
        day: null,
        date: null,
        dishes: [{ name: 'Pannbiff med lök och potatis' }, { name: 'Vegetarisk gryta med ris' }],
      },
    ]);
  });

  it('returns no days for a page without a menu', () => {
    const menu = parseMenuText(page('Välkommen!', 'Kontakt', 'info@example.com'));

    expect(menu.days).toEqual([]);
    expect(menu.raw).toContain('Välkommen!');
  });
});

describe('parseMenuText: options', () => {
  it('skips lines containing ignored words and ends the menu at extra stop words', () => {
    const text = page(
      'Måndag',
      'Köttbullar',
      'Glutenfritt bröd',
      'Tisdag',
      'Fiskgratäng',
      'Julbord 2025',
      'Sill och skinka'
    );

    const plain = parseMenuText(text);
    expect(dishes(plain, 'Måndag')).toEqual(['Köttbullar', 'Glutenfritt bröd']);

    const configured = parseMenuText(text, { ignore: ['glutenfri'], stop: ['julbord'] });
    expect(dishes(configured, 'Måndag')).toEqual(['Köttbullar']);
    expect(dishes(configured, 'Tisdag')).toEqual(['Fiskgratäng']);
  });
});

describe('parseMenu', () => {
  beforeEach(() => {
    getConfiguration.mockReset();
  });

  it('uses the ignore and stop word lists from the configuration table', async () => {
    getConfiguration.mockImplementation(async (key: string) =>
      key === 'ignored-metadata' ? { key, value: ['glutenfri'] } : { key, value: ['julbord'] }
    );

    const menu = await parseMenu(
      page('Måndag', 'Köttbullar', 'Glutenfritt bröd', 'Tisdag', 'Fisk', 'Julbord', 'Sill')
    );

    expect(getConfiguration).toHaveBeenCalledWith('ignored-metadata');
    expect(getConfiguration).toHaveBeenCalledWith('menu-stop-words');
    expect(dishes(menu, 'Måndag')).toEqual(['Köttbullar']);
    expect(dishes(menu, 'Tisdag')).toEqual(['Fisk']);
  });

  it('still parses when the configuration is missing, malformed or the database fails', async () => {
    getConfiguration
      .mockResolvedValueOnce({ key: 'ignored-metadata', value: 'not-a-list' })
      .mockRejectedValueOnce(new Error('db down'));

    const menu = await parseMenu(page('Måndag', 'Köttbullar', 'Tisdag', 'Fisk'));

    expect(dayNames(menu)).toEqual(['Måndag', 'Tisdag']);
  });
});
