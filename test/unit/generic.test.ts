// generic.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import genericWebScraper, { toLunchMenu, UNDATED_LABEL } from '../../server/scrapers/generic';

const { fetchPage, parseMenu, close, getConfiguration } = vi.hoisted(() => ({
  fetchPage: vi.fn(),
  parseMenu: vi.fn(),
  close: vi.fn(),
  getConfiguration: vi.fn(),
}));

vi.mock('../../server/scrapers/crawler', () => ({
  fetchPage,
}));

vi.mock('../../server/scrapers/parser', () => ({
  parseMenu,
}));

vi.mock('~~/server/helpers/admin-db-helper', () => ({
  getConfiguration,
}));

describe('genericWebScraper', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    close.mockResolvedValue(undefined);

    fetchPage.mockResolvedValue({
      browser: {
        close,
      },
      page: {},
      url: 'https://example.com/menu',
      html: '<html />',
      visibleText: 'menu',
    });

    parseMenu.mockResolvedValue({
      raw: 'best candidate',
      days: [
        {
          day: 'Måndag',
          date: '06/07',
          dishes: [{ name: 'Köttbullar' }, { name: 'Potatis' }],
        },
        {
          day: 'Tisdag',
          date: '07/07',
          dishes: [{ name: 'Pasta' }],
        },
      ],
    });

    getConfiguration.mockResolvedValue({
      key: '',
      value: '',
    });
  });

  it('runs the scraping pipeline and maps parsed dishes to lunch menus', async () => {
    const result = await genericWebScraper('https://example.com/menu');

    expect(fetchPage).toHaveBeenCalledWith('https://example.com/menu');
    expect(close).toHaveBeenCalledOnce();
    expect(parseMenu).toHaveBeenCalledOnce();

    expect(result).toEqual([
      {
        day: 'Måndag',
        food: 'Köttbullar\nPotatis',
      },
      {
        day: 'Tisdag',
        food: 'Pasta',
      },
    ]);
  });

  it('returns the mapped menu in debug mode', async () => {
    const result = await genericWebScraper('https://example.com/menu', true);

    expect(fetchPage).toHaveBeenCalledOnce();
    expect(parseMenu).toHaveBeenCalledOnce();

    expect(result).toEqual([
      {
        day: 'Måndag',
        food: 'Köttbullar\nPotatis',
      },
      {
        day: 'Tisdag',
        food: 'Pasta',
      },
    ]);
  });

  it('returns undefined when fetching the page fails', async () => {
    fetchPage.mockRejectedValue(new Error('Network error'));

    const result = await genericWebScraper('https://example.com/menu');

    expect(fetchPage).toHaveBeenCalledOnce();
    expect(result).toBeUndefined();
  });

  it('returns undefined and still closes the browser when parsing the menu fails', async () => {
    parseMenu.mockRejectedValue(new Error('Parse error'));

    const result = await genericWebScraper('https://example.com/menu');

    expect(fetchPage).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(result).toBeUndefined();
  });

  it('returns weekly specials alongside the days', async () => {
    parseMenu.mockResolvedValue({
      raw: '',
      days: [{ day: 'Måndag', date: null, dishes: [{ name: 'Köttbullar' }] }],
      extras: [
        { label: 'Veckans vegetariska', dishes: [{ name: 'Halloumi' }, { name: 'Falafel' }] },
        { label: 'Veckans fisk', dishes: [{ name: 'Torsk' }] },
      ],
      price: '129 kr',
    });

    const result = await genericWebScraper('https://example.com/menu');

    expect(result).toEqual({
      lunchWeek: [{ day: 'Måndag', food: 'Köttbullar' }],
      weeklySpecials: [
        { type: 'Veckans vegetariska', food: 'Halloumi\nFalafel' },
        { type: 'Veckans fisk', food: 'Torsk' },
      ],
      price: '129 kr',
    });
  });
});

describe('toLunchMenu', () => {
  it('stores dishes from a page without weekdays as a weekly special', () => {
    expect(
      toLunchMenu({
        raw: '',
        days: [{ day: null, date: null, dishes: [{ name: 'Pannbiff' }, { name: 'Gryta' }] }],
      })
    ).toEqual({
      lunchWeek: [],
      weeklySpecials: [{ type: UNDATED_LABEL, food: 'Pannbiff\nGryta' }],
    });
  });

  it('returns the lunch price even when there are no weekly specials', () => {
    expect(
      toLunchMenu({
        raw: '',
        days: [{ day: 'Måndag', date: null, dishes: [{ name: 'Köttbullar' }] }],
        price: '139 kr',
      })
    ).toEqual({
      lunchWeek: [{ day: 'Måndag', food: 'Köttbullar' }],
      weeklySpecials: [],
      price: '139 kr',
    });
  });

  it('includes a dish description and price in the stored text', () => {
    expect(
      toLunchMenu({
        raw: '',
        days: [
          {
            day: 'Måndag',
            date: null,
            dishes: [
              { name: 'Hemlagad Lasagne', description: 'serveras med sallad', price: '125 kr' },
              { name: 'Pannkakor', price: '95 kr' },
            ],
          },
        ],
      })
    ).toEqual([
      {
        day: 'Måndag',
        food: 'Hemlagad Lasagne, serveras med sallad (125 kr)\nPannkakor (95 kr)',
      },
    ]);
  });

  it('writes "Stängt" for closed days instead of an empty menu', () => {
    expect(
      toLunchMenu({
        raw: '',
        days: [
          { day: 'Måndag', date: null, dishes: [{ name: 'Pytt i panna' }] },
          { day: 'Tisdag', date: null, dishes: [], closed: true },
        ],
      })
    ).toEqual([
      { day: 'Måndag', food: 'Pytt i panna' },
      { day: 'Tisdag', food: 'Stängt' },
    ]);
  });

  it('never produces two weekly specials with the same type', () => {
    expect(
      toLunchMenu({
        raw: '',
        days: [],
        extras: [
          { label: 'Veckans sallad', dishes: [{ name: 'Caesar' }] },
          { label: 'Veckans sallad', dishes: [{ name: 'Räksallad' }] },
          { label: 'Tom', dishes: [] },
        ],
      })
    ).toEqual({
      lunchWeek: [],
      weeklySpecials: [{ type: 'Veckans sallad', food: 'Caesar\nRäksallad' }],
    });
  });
});
