import { expect, test } from '@playwright/test';
import { memberRecoveryCopy } from '../../src/lib/i18n/game/memberRecoveryCopy';

for (const locale of ['ko', 'ar', 'ur']) {
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [320, 360]) {
      test(`member recovery ${locale} ${theme} ${width}px`, async ({ page }, testInfo) => {
        test.setTimeout(75_000);
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript(({ locale, theme }) => {
          localStorage.setItem('veinvite_theme', theme);
          // The notice sets direction from its own locale; the app owns document direction.
        }, { locale, theme });
        await page.clock.install();
        const copy = memberRecoveryCopy(locale);
        for (const state of ['vote', 'sync', 'claim']) {
          await page.goto(`/qa/render?scenario=member-recovery-${state}&locale=${locale}`);
          const main = page.locator('main.gx');
          await expect(main).toBeVisible();
          if (state === 'vote') {
            await expect(main.getByRole('status')).toBeVisible();
            await expect(main.getByRole('button', { name: copy.recheck })).toHaveCount(0);
            await page.clock.fastForward(20_100);
            await expect(main.getByText(copy.voteDelayed)).toBeVisible();
          } else if (state === 'sync') {
            await expect(main.locator('.gx-map')).toBeVisible();
            await expect(main.getByRole('alert')).toHaveCount(0);
            await page.clock.fastForward(30_100);
            await expect(main.getByText(copy.progressFailed)).toBeVisible();
          } else {
            await expect(main.getByRole('alert')).toBeVisible();
            await expect(main.getByRole('button')).toHaveCount(1);
          }
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          const buttons = main.locator('button.gx-btn');
          expect(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          for (const button of await buttons.all()) {
            expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
          }
          if (state !== 'claim') {
            const recheck = main.getByRole('button', { name: copy.recheck });
            await expect(recheck).toHaveCount(1);
            await expect(recheck).toHaveCSS('direction', locale === 'ko' ? 'ltr' : 'rtl');
          }
          if (locale === 'ko' && width === 360) {
            const filename = `member-recovery-${state}-${theme}.png`;
            const screenshot = await page.screenshot({ fullPage: true });
            await testInfo.attach(filename, { body: screenshot, contentType: 'image/png' });
            // Only these public, synthetic QA screenshots; chunked for review attachment.
            if (process.env.CI) {
              const encoded = screenshot.toString('base64');
              for (let offset = 0; offset < encoded.length; offset += 4_000) {
                console.log(`MEMBER_QA_IMG|${filename}|${offset}|${encoded.slice(offset, offset + 4_000)}`);
              }
              console.log(`MEMBER_QA_END|${filename}|${encoded.length}`);
            }
          }
          if (state === 'sync') {
            await main.getByRole('button', { name: copy.recheck }).click();
            await page.clock.fastForward(16_100);
            await expect(main.getByText(copy.progressFailed)).toHaveCount(0);
          }
          if (state === 'vote') {
            await main.getByRole('button', { name: copy.recheck }).click();
            await expect(page.locator('[data-qa-checks]')).toHaveAttribute('data-qa-checks', '1');
          }
        }
      });
    }
  }
}

test('ballot timeout falls back to official vote; resume loads a ballot and retains it on a later null', async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/qa/render?scenario=member-recovery-ballot&locale=ko');
  await expect(page.locator('main.gx .gx-card[aria-busy="true"]')).toBeVisible();
  await page.clock.fastForward(10_100);
  await expect(page.locator('main.gx a[href="https://governance.vebetterdao.org/allocations"]')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('main.gx .gx-ballot')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('main.gx .gx-ballot')).toBeVisible();
});
