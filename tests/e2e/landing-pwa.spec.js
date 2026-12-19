import { expect, test } from '@playwright/test';

test('landing page registers the service worker and opens offline', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', 'manifest.json');
  await expect(page.locator('a.btn-header')).toHaveAttribute('href', 'app.html');

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      });
    }
  });

  const registration = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const keys = (await caches.keys()).filter((name) => name.startsWith('sokerimap-'));
    let cachedLanding = false;
    for (const key of keys) {
      const cache = await caches.open(key);
      if (await cache.match('./index.html')) cachedLanding = true;
    }
    return {
      active: Boolean(reg.active),
      controlled: Boolean(navigator.serviceWorker.controller),
      sameScope: reg.scope === new URL('./', location.href).href,
      cachedLanding,
    };
  });
  expect(registration).toEqual({
    active: true,
    controlled: true,
    sameScope: true,
    cachedLanding: true,
  });

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(page.locator('h1')).toContainText('Track every injection');
  await expect(page.locator('#lang-select')).toHaveValue('en');
  await expect(page.locator('.showcase')).toHaveAttribute('aria-label', 'SokeriMap screens');
  await expect.poll(() => page.evaluate(() => document.querySelector('.phone img')?.naturalWidth || 0)).toBeGreaterThan(0);

  await page.locator('.hero-actions a[href="app.html"]').click();
  await expect(page).toHaveURL(/\/app\.html#\/map$/);
  await expect(page.locator('#onb-title')).toHaveText('Give your skin room.');
});
