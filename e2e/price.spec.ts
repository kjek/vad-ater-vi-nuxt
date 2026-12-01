import { test, expect } from '@playwright/test';
import { mockRestaurants } from './__fixtures__/mock-restaurants';
import { mockAuth } from './__fixtures__/mock-auth';

test.beforeEach(async ({ page }) => {
  await mockAuth(page);
  await mockRestaurants(page);
});

test('shows the lunch price below the weekly menu', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });

  const restaurant = page.locator('[data-test="lunch-item"]', { hasText: 'Pizza Palace' });
  const price = restaurant.locator('[data-test="lunch-price"]');

  await expect(price).toHaveText('Pris: 129 kr');

  // below the weekly specials
  const specials = restaurant.locator('#weekly-specials-list');
  const specialsBox = await specials.boundingBox();
  const priceBox = await price.boundingBox();
  expect(priceBox!.y).toBeGreaterThan(specialsBox!.y + specialsBox!.height - 1);
});

test('shows no price for restaurants without one', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });

  await expect(page.locator('[data-test="lunch-price"]')).toHaveCount(1);
});
