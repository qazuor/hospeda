/**
 * AC:5:3 — A VENUE_OWNER who only has a BOLICHE does not see the menu QR step
 * in the venue welcome tour, because the QR widget renders nothing for a venue
 * whose `menu` section is `absent`. The positive control is a RESTAURANT with
 * an active trial, whose `menu` section is present. Both venues are published:
 * a draft has no QR to share, so its owner never gets the step.
 *
 * What this spec validates:
 *   1. A brand-new owner with a single BOLICHE opens `/es/mi-cuenta/comercio/`
 *      (HOS-2559: redirected to `?vertical=venue`, the only list a venue owner has)
 *      and the venue welcome tour starts by itself.
 *   2. The tour runs to the last step and never shows
 *      `account.welcomeTour.venueQr.title` ("QR de tu carta o barra", HOS-2093).
 *   3. The same flow for a RESTAURANT owner with a trial DOES show that step.
 *
 * The tour starts on this page because the page mounts `TourController` next to
 * the anchors its steps target (HOS-1856). The tourist tour (which every account
 * also qualifies for) is marked seen in the fixture so the vene tour is the one
 * that runs.
 *
 * Tags: @p0 @listing-owner
 *
 * @see apps/web/src/pages/[lang]/mi-cuenta/comercio/index.astro
 * @see apps/web/src/config/tours.ts (`web.venue.welcome`)
 * @see apps/web/src/lib/venue/menu-qr-tour-anchor.ts
 */

import { expect, type Page, test } from '@playwright/test';
import { VerticalEnum } from '@repo/schemas';
import {
    type CreatedUser,
    createUser,
    getAnyCityDestinationId,
    markProfileCompleted,
    refreshSession
} from '../../fixtures/api-helpers.ts';
import { seedCookieConsent } from '../../fixtures/browser-helpers.ts';
import { execSQL, getDbPool } from '../../fixtures/db-helpers.ts';
import { ensureListingOwnerTrial } from '../../fixtures/listing-owner-trial.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

const WEB_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:4321';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:3001';

/** The `account.welcomeTour.venueQr.title` copy in `es`. */
const VENUE_QR_TITLE = 'QR de tu carta o barra';

/** The last step of `web.venue.welcome` (`account.welcomeTour.listingViews.title`). */
const LAST_STEP_TITLE = 'Visitas a tu ficha';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Attaches the Better Auth session cookies to the browser context. */
async function authenticateContext(page: Page, sessionCookie: string): Promise<void> {
    await page.context().addCookies(
        sessionCookie.split('; ').map((part) => {
            const separator = part.indexOf('=');
            const name = separator === -1 ? part.trim() : part.slice(0, separator).trim();
            const value = separator === -1 ? '' : part.slice(separator + 1);
            return { name, value, url: WEB_URL };
        })
    );
}

/** Marks one tour as seen through the protected tour-progress endpoint. */
async function markTourSeen(options: {
    readonly sessionCookie: string;
    readonly tourId: string;
    readonly version: number;
}): Promise<void> {
    const response = await fetch(`${API_URL}/api/v1/protected/users/me/tour-progress`, {
        method: 'PATCH',
        headers: {
            'content-type': 'application/json',
            cookie: options.sessionCookie,
            Origin: WEB_URL
        },
        body: JSON.stringify({ tourId: options.tourId, version: options.version })
    });
    if (!response.ok) {
        throw new Error(
            `markTourSeen: ${response.status} ${await response.text()} for ${options.tourId}`
        );
    }
}

/** Creates a published venue listing owned by the given (just created) account. */
async function createVenue(options: {
    readonly owner: CreatedUser;
    readonly name: string;
    readonly type: 'BOLICHE' | 'RESTAURANT';
    readonly destinationId: string;
}): Promise<{ readonly id: string }> {
    const response = await fetch(`${API_URL}/api/v1/protected/venues/`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            cookie: options.owner.sessionCookie,
            Origin: WEB_URL
        },
        body: JSON.stringify({
            name: options.name,
            summary: `${options.name} is a venue created by the HOS-1856 tour spec.`,
            description:
                `${options.name} exists only to give its owner a single listing so the ` +
                'venue welcome tour has a real target set. It is deleted after the run.',
            type: options.type,
            destinationId: options.destinationId
        })
    });

    const body = (await response.json()) as {
        readonly success?: boolean;
        readonly data?: { readonly id?: string };
        readonly error?: { readonly message?: string };
    };
    if (!response.ok || !body.data?.id) {
        throw new Error(
            `createVenue(${options.type}) failed: ${response.status} ${body.error?.message ?? ''}`
        );
    }
    // The menu QR widget only exists for a published venue, so a draft would skip
    // the step whatever its type and the BOLICHE assertion would prove nothing.
    await execSQL(
        `UPDATE venues SET publication_status = 'PUBLISHED'::publication_status_enum WHERE id = $1`,
        [body.data.id]
    );
    return { id: body.data.id };
}

/**
 * Reads the visible tour step as `title + description`, so two steps that
 * share a title still differ.
 */
async function readStepSignature(page: Page): Promise<string> {
    const popover = page.locator('.driver-popover').first();
    if ((await page.locator('.driver-popover').count()) === 0) return '';
    return popover.evaluate((el) => {
        const title = el.querySelector('.driver-popover-title')?.textContent ?? '';
        const description = el.querySelector('.driver-popover-description')?.textContent ?? '';
        return `${title.trim()}\n${description.trim()}`;
    });
}

/** Runs the auto-started tour to its end and returns every popover title. */
async function runTourAndCollectTitles(page: Page): Promise<readonly string[]> {
    await page.locator('.driver-popover').waitFor({ state: 'visible', timeout: 20_000 });

    const titles: string[] = [];
    const title = page.locator('.driver-popover-title');
    const nextButton = page.locator('.driver-popover-next-btn');
    // On the last step driver.js does not hide the next button: it adds this
    // class to it (driver.js 1.8 `.driver-popover-done-btn`). Clicking it ends
    // the tour and destroys the popover, so the loop has to stop there instead
    // of waiting for a title that no longer exists on the next iteration.
    const doneButton = page.locator('.driver-popover-done-btn');

    for (let step = 0; step < 12; step += 1) {
        await title.waitFor({ state: 'visible' });
        const current = (await title.innerText()).trim();
        titles.push(current);

        if ((await doneButton.count()) > 0) {
            await doneButton.click();
            break;
        }

        const signature = await readStepSignature(page);
        await nextButton.click();
        // Wait for driver.js to render the next step instead of sleeping a
        // fixed 400 ms (HOS-2803 T-2.7). Titles repeat across the welcome-tour
        // pool, so the step is identified by title plus description.
        await expect.poll(() => readStepSignature(page)).not.toBe(signature);
    }

    // "Finalizar" tears the tour down: the popover must be gone afterwards.
    await expect(page.locator('.driver-popover')).toHaveCount(0);

    return titles;
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('AC:5:3 boliche-only owner tour skips the menu QR step @p0 @listing-owner', () => {
    test.describe.configure({ mode: 'serial' });

    const ownedUserIds: string[] = [];
    let destinationId = '';

    test.beforeAll(async () => {
        destinationId = await getAnyCityDestinationId();
    });

    test.afterAll(async () => {
        if (ownedUserIds.length > 0) {
            // `cleanupTestUsers` predates venue listings (it only lists
            // `accommodations`), and its triggers-off teardown would leave
            // orphan venues behind. Delete them first, explicitly.
            await execSQL('DELETE FROM venues WHERE owner_id = ANY($1::uuid[])', [ownedUserIds]);
            await cleanupTestUsers(getDbPool(), ownedUserIds);
        }
    });

    test('boliche-only owner skips the QR step; restaurant with trial shows it', async ({
        page,
        context
    }) => {
        // ── BOLICHE-only owner ──────────────────────────────────────────────
        const bolicheOwner = await createUser({}, { apiBaseUrl: API_URL });
        ownedUserIds.push(bolicheOwner.id);

        await createVenue({
            owner: bolicheOwner,
            name: `Boliche tour ${Date.now()}`,
            type: 'BOLICHE',
            destinationId
        });

        await markProfileCompleted({ userId: bolicheOwner.id });
        // Creating the listing grants VENUE_OWNER; re-sign-in so the browser
        // session definitely carries it.
        const bolicheCookie = await refreshSession(bolicheOwner, { apiBaseUrl: API_URL });
        // Every account also holds USER, so the tourist tour outranks the venue
        // tour. Mark it seen so the venue tour is the pending one.
        await markTourSeen({
            sessionCookie: bolicheCookie,
            tourId: 'web.tourist.welcome',
            version: 1
        });
        await authenticateContext(page, bolicheCookie);
        await seedCookieConsent(page);

        await page.goto(`${WEB_URL}/es/mi-cuenta/comercio/`);

        const bolicheTitles = await runTourAndCollectTitles(page);
        expect(bolicheTitles).not.toContain(VENUE_QR_TITLE);
        expect(bolicheTitles.at(-1)).toBe(LAST_STEP_TITLE);

        // ── RESTAURANT with trial: positive control ─────────────────────────
        const restaurantOwner = await createUser({}, { apiBaseUrl: API_URL });
        ownedUserIds.push(restaurantOwner.id);

        await createVenue({
            owner: restaurantOwner,
            name: `Restaurant tour ${Date.now()}`,
            type: 'RESTAURANT',
            destinationId
        });
        await ensureListingOwnerTrial(getDbPool(), restaurantOwner.id, VerticalEnum.VENUE);

        await markProfileCompleted({ userId: restaurantOwner.id });
        const restaurantCookie = await refreshSession(restaurantOwner, { apiBaseUrl: API_URL });
        await markTourSeen({
            sessionCookie: restaurantCookie,
            tourId: 'web.tourist.welcome',
            version: 1
        });

        // Fresh context so the first owner's session and seen-state cannot leak.
        const restaurantContext = await context.browser()?.newContext();
        if (!restaurantContext) {
            throw new Error('Unable to create a second browser context');
        }
        const restaurantPage = await restaurantContext.newPage();
        try {
            await authenticateContext(restaurantPage, restaurantCookie);
            await seedCookieConsent(restaurantPage);

            await restaurantPage.goto(`${WEB_URL}/es/mi-cuenta/comercio/`);

            const restaurantTitles = await runTourAndCollectTitles(restaurantPage);
            expect(restaurantTitles).toContain(VENUE_QR_TITLE);
            expect(restaurantTitles.at(-1)).toBe(LAST_STEP_TITLE);
        } finally {
            await restaurantContext.close();
        }
    });
});
