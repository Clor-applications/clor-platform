import { expect, type Page } from '@playwright/test';
import { choose } from '../support/ui';

/**
 * A new person signs up and sets up a company, as from clor.in's People page
 * (/signup?app=people), and lands in People. Returns what they typed.
 */
export async function signUpForPeople(page: Page, o: { name: string; email: string; password: string; company: string; state?: string }) {
  await page.goto('/signup?app=people');
  await expect(page.getByRole('heading', { level: 1, name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Your name').fill(o.name);
  await page.getByLabel('Email address').fill(o.email);
  await page.getByLabel('Password', { exact: true }).fill(o.password);
  const signedUp = page.waitForResponse((r) => r.request().method() === 'POST' && /\/auth\/signup$/.test(new URL(r.url()).pathname));
  await page.getByRole('button', { name: 'Create account' }).click();

  /*
   * The company waits for the email proof (R2): the screen asks them to open the link.
   * Open it as they would, with the link's token (the API hands it back outside production),
   * then go on from the same screen.
   */
  const reply = await signedUp;
  expect(reply.ok(), 'sign-up should succeed').toBe(true);
  const { devVerifyToken } = (await reply.json()) as { devVerifyToken?: string };
  expect(devVerifyToken, 'the API returns the email link token outside production').toBeTruthy();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const proved = await page.request.post(new URL('verify-email', reply.url()).toString(), { data: { token: devVerifyToken } });
  expect(proved.ok(), 'the email link should prove the address').toBe(true);
  await page.getByRole('button', { name: /I have opened the link/ }).click();

  await page.getByLabel('Company name').fill(o.company);
  await choose(page.getByLabel('State', { exact: true }), o.state || 'Karnataka');
  await page.getByRole('button', { name: 'Continue' }).click();

  /* People is already chosen, from the address. */
  await expect(page.getByRole('button', { name: /^People / })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: `Open ${o.company}` }).click();
  await expect(page).toHaveURL(/\/o\/\d{10}\//, { timeout: 30_000 });
  return o;
}
