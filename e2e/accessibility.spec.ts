import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { account, wedding, navigate } from './helpers';
test('WCAG 2.1 AA audit, responsive layouts and keyboard help', async ({ page }, testInfo) => {
  test.setTimeout(240000);
  await page.goto('/login');
  await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
  const audit = async (name: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    if (result.violations.length)
      console.log(
        'AXE_COMPUTED ' +
          JSON.stringify(
            await page.evaluate(
              (selectors) => ({
                theme: document.documentElement.dataset.theme,
                body: getComputedStyle(document.body).color,
                nodes: selectors.map((selector) => {
                  const element = document.querySelector(selector);
                  return {
                    selector,
                    color: element ? getComputedStyle(element).color : null,
                    opacity: element ? getComputedStyle(element).opacity : null,
                  };
                }),
              }),
              result.violations.flatMap((item) =>
                item.nodes.flatMap((node) =>
                  node.target.filter((target): target is string => typeof target === 'string'),
                ),
              ),
            ),
          ),
      );
    await testInfo.attach(name + '-axe', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json',
    });
    expect.soft(result.violations, name + ' accessibility violations').toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(name + '.png'), fullPage: true });
  };
  await audit('login');
  await account(page);
  await wedding(page);
  for (const theme of ['light', 'dark']) {
    for (const path of [
      '',
      'events',
      'guests',
      'tasks',
      'vendors',
      'expenses',
      'chat',
      'reminders',
      'reports',
      'settings',
    ]) {
      await navigate(page, path);
      const themeButton = page.getByRole('button', {
        name: 'Switch to ' + theme + ' mode',
        exact: true,
      });
      if (await themeButton.isVisible()) await themeButton.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('body')).toHaveCSS(
        'color',
        theme === 'dark' ? 'rgb(241, 242, 233)' : 'rgb(37, 59, 48)',
      );
      await expect(page.getByText('Bringing the details together.')).toHaveCount(0);
      await expect(page.locator('main .spinner:visible')).toHaveCount(0);
      if (path === 'settings') {
        await expect(page.locator('.member-info > strong')).toBeVisible();
        await expect(page.locator('.member-info > strong')).toHaveCSS(
          'color',
          theme === 'dark' ? 'rgb(241, 242, 233)' : 'rgb(37, 59, 48)',
        );
      }
      await expect(page.locator('.main-content > div').first()).toHaveCSS('opacity', '1');
      await audit(theme + '-' + (path || 'overview'));
      expect
        .soft(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          'Page must fit viewport',
        )
        .toBe(true);
    }
  }
  await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeVisible();
});
