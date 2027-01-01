/** Seed this device and save employee app sessions. Web sessions rotate per browser. */
import { test as setup } from '@playwright/test';

import { seed } from '../support/seed';
import { authFile, deviceOf } from '../support/world';
import { signInApp } from '../pages/signIn';

setup('build the world and sign employees in', { tag: '@smoke' }, async ({ browser }, testInfo) => {
  setup.setTimeout(180_000);
  const device = deviceOf(testInfo.project.name);
  const w = await seed(device);

  for (const who of Object.keys(w.appUsers)) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signInApp(page, w.appUsers[who].company, w.appUsers[who].code, w.password);
    await ctx.storageState({ path: authFile(device, `app-${who}`) });
    await ctx.close();
  }
});
