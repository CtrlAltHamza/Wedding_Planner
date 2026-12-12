import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
export const password = 'Synthetic9!Wedding';
export async function account(page: Page) {
  const email = randomUUID() + '@example.test';
  await page.goto('/signup');
  await page.getByLabel('Your name', { exact: true }).fill('Synthetic Planner');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create my account' }).click();
  await page.getByRole('link', { name: 'Verify my email' }).click();
  await page.getByRole('button', { name: 'Verify my email', exact: true }).click();
  await page.getByRole('link', { name: 'Continue to sign in' }).click();
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in to your planner' }).click();
  await expect(page.getByRole('heading', { name: /Hello, Synthetic/ })).toBeVisible();
  return { email, password };
}
export async function wedding(page: Page) {
  await page.getByRole('button', { name: 'New celebration' }).click();
  const dialog = page.getByRole('dialog', { name: 'A new celebration' });
  await dialog.getByLabel('Wedding name').fill('Synthetic wedding');
  const date = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  await dialog.getByLabel('Wedding date').fill(date);
  await dialog.getByRole('button', { name: 'Create celebration' }).click();
  await expect(page).toHaveURL(/\/app\/weddings\/[a-f0-9-]+$/);
  await expect(page.getByRole('heading', { name: 'Synthetic wedding' })).toBeVisible();
  return page.url().split('/').at(-1)!;
}
export async function navigate(page: Page, path: string) {
  const url = new URL(page.url()),
    parts = url.pathname.split('/'),
    id = parts[3];
  await page.goto('/app/weddings/' + id + (path ? '/' + path : ''));
  await expect(page.locator('main h1')).toBeVisible();
}
