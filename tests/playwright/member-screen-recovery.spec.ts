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
            await testInfo.attach(`member-recovery-${state}-${theme}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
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
