/**
 * VISUAL-KIT — visual regression of every Mi Cuenta kit component state, in
 * light and dark, at desktop 1280 and mobile 375 (HOS-2471, HOS-2413 T-030).
 *
 * Preconditions:
 *   - e2e:seed has run (`e2e-tourist@local.test` exists; the kit page lives
 *     under `/mi-cuenta/`, which requires a session).
 *   - The web server runs with `HOSPEDA_ACCOUNT_KIT_GALLERY=true`
 *     (`playwright.visual.config.ts` sets it when it boots the server).
 *   - Run ONLY through `e2e:test:visual` / `e2e:visual:update`: the browser
 *     must be the pinned Playwright Docker image, or nothing matches.
 *
 * What it shoots:
 *   - Every `[data-visual]` block of `/es/mi-cuenta/kit/` as an element
 *     screenshot. The list is read from the page, so a component added to the
 *     gallery is covered automatically (its first run fails until its
 *     baseline is generated and committed).
 *   - The four overlays (`?open=dialog|confirm|drawer-bottom|drawer-right`) as
 *     viewport screenshots, because they cover the page.
 *
 * Tags: @visual @account
 */

import { expect, type Page, test } from '@playwright/test';
import {
    prepareVisualPage,
    settleVisualPage,
    VISUAL_MATRIX,
    visualFileSegment
} from '../../fixtures/visual-helpers.ts';

const KIT_PATH = '/es/mi-cuenta/kit/';

/** Overlays the gallery opens statically through `?open=` (KitGalleryFeedback). */
const OVERLAYS = ['dialog', 'confirm', 'drawer-bottom', 'drawer-right'] as const;

/**
 * The kit gallery lives inside the account shell, whose mobile tab bar (HOS-2756) is
 * fixed to the bottom edge. Element screenshots scroll their target into view and
 * would capture the bar on top of it, so every kit baseline would change with the
 * shell. The bar is the shell's, not the kit's: it is covered by
 * `account-shell.visual.spec.ts`, and hidden for the element screenshots so a kit
 * baseline moves only when a kit component does. The full-page overlay screenshots
 * keep it: a dialog opened over the shell is exactly what the user sees.
 */
async function hideShellTabBar({ page }: { readonly page: Page }): Promise<void> {
    await page.addStyleTag({ content: '[data-account-tab-bar]{display:none !important}' });
}

/**
 * Per-snapshot tolerance above the global `maxDiffPixelRatio: 0.001`
 * (`playwright.visual.config.ts`). Owner-approved (HOS-2803 T-2.7) and limited
 * to the snapshots measured flaking: on CI runs of unrelated branches only
 * glyph edges lit up in the diff (font antialiasing), at 233 px (~0.00104) and
 * 304-310 px (~0.0013). Do not add entries without a diff that shows the same.
 */
const FONT_ANTIALIAS_TOLERANCE: Readonly<Record<string, number>> = {
    'MyContentList-locked--light-desktop.png': 0.0015,
    'HoursEditor-week--light-mobile.png': 0.0015
};

test.describe('VISUAL-KIT: Mi Cuenta kit gallery @visual @account', () => {
    for (const { theme, viewport } of VISUAL_MATRIX) {
        test(`every kit state — ${theme} ${viewport}`, async ({ page, context }) => {
            await prepareVisualPage({ page, context, theme, viewport });
            const status = await settleVisualPage({ page, path: KIT_PATH, theme });
            expect(status, 'the kit gallery must be enabled for the visual run').toBe(200);
            await hideShellTabBar({ page });

            const names = await page
                .locator('[data-visual]')
                .evaluateAll((nodes) =>
                    nodes.map((node) => node.getAttribute('data-visual') ?? '')
                );
            // A gallery that rendered nothing would make this test pass vacuously.
            expect(names.length, 'the gallery rendered no [data-visual] block').toBeGreaterThan(0);
            expect(new Set(names).size, 'data-visual names must be unique').toBe(names.length);

            // A tolerance entry whose snapshot no longer exists (renamed block,
            // typo) would silently relax nothing: fail instead.
            const files = new Set(
                names.map((name) => `${visualFileSegment({ name })}--${theme}-${viewport}.png`)
            );
            const suffix = `--${theme}-${viewport}.png`;
            const staleTolerances = Object.keys(FONT_ANTIALIAS_TOLERANCE).filter(
                (file) => file.endsWith(suffix) && !files.has(file)
            );
            expect(staleTolerances, 'tolerance entries without a snapshot').toEqual([]);

            for (const name of names) {
                const file = `${visualFileSegment({ name })}--${theme}-${viewport}.png`;
                const maxDiffPixelRatio = FONT_ANTIALIAS_TOLERANCE[file];
                await expect
                    .soft(page.locator(`[data-visual="${name}"]`))
                    .toHaveScreenshot(
                        ['kit', file],
                        maxDiffPixelRatio === undefined ? {} : { maxDiffPixelRatio }
                    );
            }
        });

        for (const overlay of OVERLAYS) {
            test(`overlay ${overlay} — ${theme} ${viewport}`, async ({ page, context }) => {
                await prepareVisualPage({ page, context, theme, viewport });
                await settleVisualPage({ page, path: `${KIT_PATH}?open=${overlay}`, theme });
                await expect(
                    page.getByRole(overlay === 'confirm' ? 'alertdialog' : 'dialog')
                ).toBeVisible();

                await expect(page).toHaveScreenshot([
                    'kit-overlays',
                    `${overlay}--${theme}-${viewport}.png`
                ]);
            });
        }
    }
});
