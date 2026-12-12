import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { account, wedding, navigate } from './helpers';
test('complete collaborative planning journey', async ({ page }, info) => {
  test.setTimeout(180000);
  await account(page);
  await wedding(page);
  await navigate(page, 'events');
  await page.getByRole('button', { name: 'Add event', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: 'Add event', exact: true });
  await dialog.getByLabel('Event name', { exact: true }).fill('Synthetic Walima');
  await dialog
    .getByLabel('Starts at', { exact: true })
    .fill(DateTime.now().plus({ days: 14 }).setZone('Asia/Karachi').toFormat("yyyy-LL-dd'T'HH:mm"));
  await dialog.getByLabel('Venue', { exact: true }).fill('Synthetic garden');
  await dialog.getByRole('button', { name: 'Add event', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await navigate(page, 'guests');
  await page.getByRole('button', { name: 'Add guest', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Add guest', exact: true });
  await dialog.getByLabel('Guest name', { exact: true }).fill('Synthetic Guest');
  await dialog.getByLabel('Phone (E.164, starting with +)').fill('+12025550101');
  await dialog.getByLabel('This guest has explicitly agreed to WhatsApp reminders').check();
  await dialog.getByLabel('How and when did they opt in?').fill('Synthetic written consent');
  await dialog.getByRole('button', { name: 'Add guest', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await navigate(page, 'events');
  await page.getByRole('button', { name: 'Guest list for Synthetic Walima' }).click();
  dialog = page.getByRole('dialog', { name: 'Synthetic Walima · guest list' });
  await dialog.getByLabel('Add to this event').selectOption({ label: 'Synthetic Guest' });
  await dialog.getByRole('button', { name: 'Add guest to event' }).click();
  await expect(dialog.getByText('Reminder consent granted')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await navigate(page, 'expenses');
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Add expense', exact: true });
  await dialog.getByLabel('Description', { exact: true }).fill('Synthetic dinner');
  await dialog.getByLabel('Event', { exact: true }).selectOption({ label: 'Synthetic Walima' });
  await dialog.getByLabel('Category', { exact: true }).selectOption('food');
  await dialog.getByLabel('Amount (PKR)', { exact: true }).fill('0.01');
  await dialog.getByRole('button', { name: 'Add expense', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.metric-grid')).toContainText('0.01');
  const amountCell = page.locator('td[data-cell="0-3"]');
  await amountCell.focus();
  await page.keyboard.press('Enter');
  await amountCell.getByLabel('Edit amountMinor').fill('1000.25');
  await page.keyboard.press('Enter');
  await expect(amountCell).toContainText('1,000.25');
  const cell = page.locator('td[data-cell="0-0"]');
  await cell.focus();
  await page.keyboard.press('Enter');
  await cell.getByLabel('Edit description').fill('Synthetic dinner edited');
  await page.keyboard.press('Enter');
  await expect(cell).toHaveText('Synthetic dinner edited');
  await page.getByRole('button', { name: 'Undo last cell edit' }).click();
  await expect(cell).toHaveText('Synthetic dinner');
  await expect(page.getByRole('heading', { name: 'Budget & commitments' })).toBeVisible();
  await navigate(page, 'settings');
  const chartPreference = page.getByRole('checkbox', {
    name: 'Show budget and spending charts on the expense page',
  });
  await expect(chartPreference).toBeChecked();
  await chartPreference.uncheck();
  await expect(page.getByText('Chart preference saved.', { exact: true })).toBeVisible();
  await navigate(page, 'expenses');
  await expect(page.getByRole('heading', { name: 'Budget & commitments' })).not.toBeVisible();
  await expect(page.locator('td[data-cell="0-0"]')).toHaveText('Synthetic dinner');
  await navigate(page, 'settings');
  await chartPreference.check();
  await expect(chartPreference).toBeEnabled();
  await navigate(page, 'expenses');
  await expect(page.getByRole('heading', { name: 'Budget & commitments' })).toBeVisible();
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Payments & receipts' });
  await dialog.getByLabel('Payment (PKR)', { exact: true }).fill('100.00');
  await dialog.getByRole('button', { name: 'Record payment', exact: true }).click();
  await expect(dialog.locator('.payment-list > div')).toHaveCount(1);
  await dialog.getByLabel(/Add receipt/).setInputFiles({
    name: 'synthetic.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% Synthetic fixture\n%%EOF'),
  });
  await dialog.getByRole('button', { name: 'Upload receipt' }).click();
  await expect(dialog.getByText('synthetic.pdf', { exact: true })).toBeVisible();
  const receipt = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download synthetic.pdf' }).click();
  expect((await receipt).suggestedFilename()).toBe('synthetic.pdf');
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.screenshot({ path: info.outputPath('expenses.png'), fullPage: true });
  await navigate(page, 'chat');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  const peer = await page.context().newPage();
  await peer.goto(page.url());
  await expect(peer.getByText('Connected', { exact: true })).toBeVisible();
  const body = '<img src=x onerror=alert(1)> Plain text shared safely.';
  await page.getByLabel('Message', { exact: true }).fill(body);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(peer.locator('.chat-message p').filter({ hasText: body })).toBeVisible();
  await expect(peer.locator('.chat-message img')).toHaveCount(0);
  await expect(page.locator('.chat-message p').filter({ hasText: body })).toHaveCount(1);
  await peer.close();
  await navigate(page, 'reminders');
  await expect(page.getByText('Mock mode is active.')).toBeVisible();
  await expect(page.getByText(/1 eligible guest/)).toBeVisible();
  await page.getByRole('button', { name: 'Schedule mock reminders' }).click();
  await expect(page.locator('.reminder-list article')).toHaveCount(3);
  await page
    .locator('.reminder-list article')
    .first()
    .getByRole('button', { name: 'Delivery details' })
    .click();
  dialog = page.getByRole('dialog', { name: 'Guest delivery status' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await navigate(page, 'reports');
  await page.getByRole('button', { name: 'Generate report' }).click();
  const report = page.locator('.report-list article').first();
  await expect(report.getByText('ready', { exact: true })).toBeVisible({ timeout: 30000 });
  const file = page.waitForEvent('download');
  await report.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await file).suggestedFilename()).toMatch(/\.pdf$/);
  await page.screenshot({ path: info.outputPath('reports.png'), fullPage: true });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your reports.' })).toBeVisible();
});
