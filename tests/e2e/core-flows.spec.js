import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test } from '@playwright/test';

const SENSOR_ZONE_ID = 'abd-l-upper';
const SENSOR_ZONE_NAME = 'Left abdomen, upper';
const SENSOR_BRAND = 'Test Sensor';

async function finishOnboarding(page) {
  await page.goto('/app.html');
  await expect(page.locator('#onb-title')).toBeVisible();
  await page.locator('[data-action="onb-language"][data-lang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('#onb-ack').check();
  await page.locator('[data-action="onb-finish"]').click();
  await expect(page.locator('.view-map')).toBeVisible();
}

async function logSensor(page, { start = null } = {}) {
  await page.locator('[data-action="map-device"][data-device="sensor"]').click();
  await expect(page.locator('[data-action="map-device"][data-device="sensor"]')).toHaveAttribute('aria-pressed', 'true');

  await page.locator(`.map-zone[data-zone-id="${SENSOR_ZONE_ID}"] .zone-rect`).click();
  const dialog = page.locator('#app-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#dialog-title')).toHaveText('Manual entry');
  await expect(page.locator('#dlg-dev-sensor')).toBeChecked();
  await expect(page.locator('#dlg-zone')).toHaveValue(SENSOR_ZONE_ID);

  if (start) await page.locator('#dlg-start').fill(start);
  await page.locator('#dlg-brand').fill(SENSOR_BRAND);
  await dialog.locator('[data-dialog-submit]').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.view-map')).toBeVisible();
}

async function openWorn(page) {
  await page.locator('.bottom-nav a[href="#/worn"]').click();
  await expect(page.locator('.view-worn')).toBeVisible();
}

test('onboarding requires acknowledgement and opens the map', async ({ page }) => {
  await page.goto('/app.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#onb-title')).toHaveText('Give your skin room.');
  await expect(page.locator('[data-action="onb-language"]')).toHaveCount(6);

  for (const lang of ['tr', 'de', 'fr', 'es', 'it']) {
    const button = page.locator(`[data-action="onb-language"][data-lang="${lang}"]`);
    await button.click();
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
  await page.locator('[data-action="onb-language"][data-lang="en"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.locator('[data-action="onb-finish"]').click();
  await expect(page.locator('#onb-error')).toBeVisible();
  await expect(page.locator('#onb-error')).toHaveText('Tick the acknowledgement box to continue.');
  await expect(page.locator('.onboarding')).toBeVisible();

  await page.locator('#onb-ack').check();
  await page.locator('[data-action="onb-finish"]').click();

  await expect(page.locator('.onboarding')).toHaveCount(0);
  await expect(page.locator('.view-map')).toBeVisible();
  await expect(page).toHaveURL(/#\/map$/);
  await expect(page.locator('#bottom-nav')).toBeVisible();
  await expect(page.locator('#bottom-nav .nav-item')).toHaveCount(5);
});

test('logs a sensor placement from the map', async ({ page }) => {
  await finishOnboarding(page);
  await logSensor(page);

  await openWorn(page);
  const activeCard = page.locator('.active-card[data-device="sensor"]');
  await expect(activeCard).toBeVisible();
  await expect(activeCard).toContainText(SENSOR_ZONE_NAME);
  await expect(activeCard).toContainText(SENSOR_BRAND);
  await expect(activeCard.locator('[data-day-label]')).toContainText('Day 1');
});

test('ends a worn sensor and moves it to history', async ({ page }) => {
  await finishOnboarding(page);
  await logSensor(page);
  await openWorn(page);

  const activeCard = page.locator('.active-card[data-device="sensor"]');
  await expect(activeCard).toBeVisible();
  await activeCard.locator('[data-action="end-placement"]').click();

  const dialog = page.locator('#app-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#dialog-title')).toHaveText('End placement');
  await dialog.locator('input[name="endReason"][value="completed"]').check();
  await dialog.locator('[data-dialog-submit]').click();

  await expect(dialog).toBeHidden();
  await expect(activeCard).toHaveCount(0);
  const historyCard = page.locator('.history-card').filter({ hasText: SENSOR_ZONE_NAME });
  await expect(historyCard).toBeVisible();
  await expect(historyCard).toContainText('Completed normally');
  await expect(historyCard).toContainText(SENSOR_BRAND);
});

test('keeps the app and saved placement after an offline reload', async ({ page, context }) => {
  await finishOnboarding(page);
  await logSensor(page);
  await openWorn(page);
  await expect(page.locator('.active-card[data-device="sensor"]')).toContainText(SENSOR_ZONE_NAME);

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      });
    }
  });
  await expect.poll(async () => page.evaluate(async () => {
    const keys = await caches.keys();
    for (const key of keys.filter((name) => name.startsWith('sokerimap-'))) {
      const cache = await caches.open(key);
      if (await cache.match('./app.html')) return true;
    }
    return false;
  })).toBe(true);

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });

  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(page.locator('.view-worn')).toBeVisible();
  const activeCard = page.locator('.active-card[data-device="sensor"]');
  await expect(activeCard).toBeVisible();
  await expect(activeCard).toContainText(SENSOR_ZONE_NAME);
  await expect(activeCard).toContainText(SENSOR_BRAND);
  await expect(page.locator('#bottom-nav')).toBeVisible();
});

test('delete all data needs two confirmations and resets to onboarding', async ({ page }) => {
  await finishOnboarding(page);
  await logSensor(page);
  await openWorn(page);
  await expect(page.locator('.active-card[data-device="sensor"]')).toContainText(SENSOR_ZONE_NAME);

  await page.locator('.bottom-nav a[href="#/settings"]').click();
  await expect(page.locator('.view-settings')).toBeVisible();
  const deleteAll = page.locator('[data-action="delete-all-step1"]');
  const dialog = page.locator('#app-dialog');
  const footerCancel = '.dialog-footer [data-action="dialog-close"]';

  await deleteAll.click();
  await expect(page.locator('#dialog-title')).toHaveText('Delete all data?');
  await expect(dialog.locator(footerCancel)).toBeFocused();
  await dialog.locator(footerCancel).click();
  await expect(dialog).toBeHidden();
  await expect(deleteAll).toBeFocused();

  await deleteAll.click();
  await dialog.locator('[data-dialog-submit]').click();
  await expect(page.locator('#dialog-title')).toHaveText('Final confirmation');
  await expect(page.locator('#delete-all-confirm')).toBeFocused();
  await dialog.locator(footerCancel).click();
  await expect(dialog).toBeHidden();
  await expect(deleteAll).toBeFocused();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('sokerimap.state.v1') || '{}').placements?.length || 0)).toBe(1);

  await deleteAll.click();
  await expect(page.locator('#dialog-title')).toHaveText('Delete all data?');
  await dialog.locator('[data-dialog-submit]').click();
  await expect(page.locator('#delete-all-confirm')).toBeFocused();
  await dialog.locator('[data-dialog-submit]').click();
  await expect(dialog.locator('[data-form-error]')).toHaveText('You must type DELETE to confirm.');
  await page.locator('#delete-all-confirm').fill('delete');
  await dialog.locator('[data-dialog-submit]').click();
  await expect(dialog.locator('[data-form-error]')).toHaveText('You must type DELETE to confirm.');
  await expect(dialog).toBeVisible();
  await page.locator('#delete-all-confirm').fill('DELETE');
  await dialog.locator('[data-dialog-submit]').click();
  await expect(dialog).toBeHidden();

  await expect(page.locator('.onboarding')).toBeVisible();
  await expect(page.locator('#bottom-nav')).toBeHidden();
  await expect(page).toHaveURL(/#\/map$/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('sokerimap.state.v1'))).toBeNull();
  await expect(page.locator('#toast')).toContainText('All data deleted.');

  await page.reload();
  await expect(page.locator('.onboarding')).toBeVisible();
  await expect(page).toHaveURL(/#\/map$/);
  await page.locator('#onb-ack').check();
  await page.locator('[data-action="onb-finish"]').click();
  await expect(page.locator('.view-map')).toBeVisible();
  await expect(page).toHaveURL(/#\/map$/);
});

test('replace import swaps records and applies imported settings', async ({ page }) => {
  await finishOnboarding(page);
  await logSensor(page);
  await openWorn(page);
  await expect(page.locator('.active-card[data-device="sensor"]')).toContainText(SENSOR_BRAND);
  await page.locator('.bottom-nav a[href="#/settings"]').click();
  await expect(page.locator('.view-settings')).toBeVisible();

  const start = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
  const payload = {
    app: 'SokeriMap',
    exportVersion: 1,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      language: 'en',
      hemisphere: 'south',
      theme: 'dark',
      largeText: true,
      devices: { injection: true, infusion: true, sensor: true },
      preset: 'adult',
      wearDays: { sensor: 7, infusion: 4 },
      restDays: { injection: 21, infusion: 14, sensor: 7 },
      brands: {
        injection: ['ImportedBrand'],
        infusion: ['ImportedInfusion'],
        sensor: ['ImportedSensor'],
      },
      adhesives: ['ImportedAdhesive'],
      skinPreps: ['ImportedPrep'],
      onboarded: true,
      acknowledgedAt: new Date().toISOString(),
    },
    placements: [{
      id: 'import-replace-1',
      deviceType: 'sensor',
      zoneId: 'abd-l-upper',
      start,
      end: null,
      endReason: null,
      brand: 'ReplaceBrand',
      adhesive: '',
      skinPrep: '',
      needleLength: null,
      concerns: [],
      concernsResolved: false,
      notes: 'replace test',
      isDemo: false,
    }],
  };
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-action="import-json"]').click(),
  ]);
  await chooser.setFiles({
    name: 'replace-import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload)),
  });

  const dialog = page.locator('#app-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#dialog-title')).toHaveText('Import JSON');
  await expect(page.locator('[data-import-new-label]')).toHaveText('New records to add');
  await expect(page.locator('[data-import-new-value]')).toHaveText('1');
  await expect(page.locator('[data-import-dup-label]')).toHaveText('Already present (will be skipped)');
  await expect(page.locator('[data-import-dup-value]')).toHaveText('0');

  await page.locator('#app-dialog input[name="importMode"][value="replace"]').check();
  await expect(page.locator('[data-import-new-label]')).toHaveText('Records to import');
  await expect(page.locator('[data-import-new-value]')).toHaveText('1');
  await expect(page.locator('[data-import-dup-label]')).toHaveText('Current records to be replaced');
  await expect(page.locator('[data-import-dup-value]')).toHaveText('1');
  await expect(dialog.locator('[data-dialog-submit]')).toHaveText('Replace and import');
  await dialog.locator('[data-dialog-submit]').click();
  await expect(dialog).toBeHidden();

  await expect(page.locator('#toast')).toContainText('1 record and settings imported.');
  await expect(page.locator('[data-action="import-json"]')).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-large-text', 'true');
  await expect(page.locator('#set-theme')).toHaveValue('dark');
  await expect(page.locator('#set-large')).toBeChecked();
  await expect(page.locator('#set-hemisphere')).toHaveValue('south');
  await expect(page.locator('#set-wear-sensor')).toHaveValue('7');
  await expect(page.locator('#sug-brands-injection')).toHaveValue('ImportedBrand');
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('sokerimap.state.v1'));
    return { count: saved.placements.length, id: saved.placements[0]?.id, hemisphere: saved.settings.hemisphere };
  })).toEqual({ count: 1, id: 'import-replace-1', hemisphere: 'south' });

  await openWorn(page);
  await expect(page.locator('.active-card[data-device="sensor"]')).toContainText('ReplaceBrand');
  await expect(page.locator('.active-card[data-device="sensor"]')).not.toContainText(SENSOR_BRAND);
  await page.reload();
  await expect(page.locator('.view-worn')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('reminder notifications use granted permission and open the worn view on click', async ({ page }) => {
  await page.addInitScript(() => {
    const mock = { permission: 'default', requests: 0 };
    window.__notificationMock = mock;
    window.__swMessages = [];

    class MockNotification {
      static get permission() {
        return mock.permission;
      }

      static requestPermission() {
        mock.requests += 1;
        mock.permission = 'granted';
        return Promise.resolve('granted');
      }
    }

    Object.defineProperty(window, 'Notification', { configurable: true, value: MockNotification });

    const registration = {
      active: {
        postMessage(message) {
          window.__swMessages.push(message);
        },
      },
    };
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        ready: Promise.resolve(registration),
        register: () => Promise.resolve(registration),
      },
    });
  });

  await finishOnboarding(page);
  const startDate = new Date(Date.now() - 11 * 24 * 60 * 60 * 1000);
  const pad = (value) => String(value).padStart(2, '0');
  const startValue = `${startDate.getFullYear()}-${pad(startDate.getMonth() + 1)}-${pad(startDate.getDate())}T${pad(startDate.getHours())}:${pad(startDate.getMinutes())}`;
  await logSensor(page, { start: startValue });
  await expect(page.locator('.banner-due')).toBeVisible();
  const placementId = await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('sokerimap.state.v1'));
    return saved.placements.find((item) => item.deviceType === 'sensor' && !item.end)?.id || null;
  });
  expect(placementId).toBeTruthy();

  await page.locator('.bottom-nav a[href="#/settings"]').click();
  await expect(page.locator('.view-settings')).toBeVisible();
  await expect(page.locator('[data-action="enable-notifications"]')).toBeVisible();
  expect(await page.evaluate(() => ({
    permission: window.__notificationMock.permission,
    requests: window.__notificationMock.requests,
    messages: window.__swMessages.length,
  }))).toEqual({ permission: 'default', requests: 0, messages: 0 });

  await page.locator('[data-action="enable-notifications"]').click();
  await expect(page.locator('[data-action="test-notification"]')).toBeVisible();
  await expect(page.locator('#toast')).toContainText('Notifications are on');
  await expect.poll(() => page.evaluate(() => window.__swMessages.length)).toBe(1);
  const reminderMessage = await page.evaluate(() => window.__swMessages[0]);
  expect(reminderMessage).toMatchObject({
    type: 'SHOW_NOTIFICATION',
    payload: {
      title: 'SokeriMap reminder',
      body: 'CGM sensor (Left abdomen, upper) reached its 10-day nominal wear time.',
      tag: `${placementId}:10`,
      lang: 'en',
      data: { url: './app.html#/worn' },
    },
  });
  expect(reminderMessage.payload.icon).toMatch(/\/icons\/icon-192\.png$/);
  expect(reminderMessage.payload.badge).toBe(reminderMessage.payload.icon);
  expect(await page.evaluate(() => ({
    permission: window.__notificationMock.permission,
    requests: window.__notificationMock.requests,
  }))).toEqual({ permission: 'granted', requests: 1 });
  expect(await page.evaluate((tag) => {
    const notified = JSON.parse(localStorage.getItem('sokerimap.notified.v1') || '{}');
    return Boolean(notified[tag]);
  }, `${placementId}:10`)).toBe(true);

  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__swMessages.length)).toBe(1);

  await page.locator('[data-action="test-notification"]').click();
  await expect(page.locator('#toast')).toContainText('Test notification sent.');
  await expect.poll(() => page.evaluate(() => window.__swMessages.length)).toBe(2);
  const testMessage = await page.evaluate(() => window.__swMessages[1]);
  expect(testMessage).toMatchObject({
    type: 'SHOW_NOTIFICATION',
    payload: {
      title: 'SokeriMap test notification',
      body: 'Notifications work on this device.',
      tag: 'sokerimap-test',
      lang: 'en',
      data: { url: './app.html#/worn' },
    },
  });

  const swSource = readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
  const listeners = {};
  const notifications = [];
  const result = { closed: false, focused: false, navigatedTo: null, opened: [] };
  const scope = `${new URL(page.url()).origin}/`;
  const swSelf = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    registration: {
      scope,
      showNotification(title, options) {
        notifications.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: async () => [{
        focus: async () => {
          result.focused = true;
          return true;
        },
        navigate: async (url) => {
          result.navigatedTo = url;
          return true;
        },
      }],
      openWindow: async (url) => {
        result.opened.push(url);
        return null;
      },
    },
  };
  runInNewContext(swSource, { self: swSelf, URL });

  const dispatch = async (type, event = {}) => {
    const pending = [];
    listeners[type]({ ...event, waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);
  };

  await dispatch('message', { data: reminderMessage });
  expect(notifications).toHaveLength(1);
  expect(notifications[0]).toMatchObject({
    title: reminderMessage.payload.title,
    options: {
      body: reminderMessage.payload.body,
      tag: reminderMessage.payload.tag,
      data: { url: './app.html#/worn' },
    },
  });

  await dispatch('notificationclick', {
    notification: {
      data: notifications[0].options.data,
      close: () => {
        result.closed = true;
      },
    },
  });
  expect(result).toEqual({ closed: true, focused: true, navigatedTo: `${scope}app.html#/worn`, opened: [] });

  await page.goto(result.navigatedTo);
  await expect(page.locator('.view-worn')).toBeVisible();
  await expect(page.locator('.active-card[data-device="sensor"]')).toContainText(SENSOR_ZONE_NAME);
});
