/**
 * LISTING-OWNER-05 — Contact section has an editable `website` field; social
 * section includes `linkedIn` input (SPEC-253 T-030; website restored by HOS-2773).
 *
 * Validates:
 *   1. The contact section contains one website textbox. SPEC-253 AC-4 had
 *      removed it; HOS-2773 (owner decision) made it editable again for
 *      venues and experiences.
 *   2. The social fieldset DOES contain a textbox whose accessible name is
 *      "LinkedIn" (the shared field kit labels it with a visible `<label>`).
 *   3. A value entered in the linkedIn input is saved (PATCH succeeds) and
 *      persists (re-opening the editor shows the pre-filled value).
 *
 * Actor: venue-owner-julieta@local.test (role VENUE_OWNER).
 * Listing: la-parrilla-del-puerto (venue).
 *
 * Tags: @p0 @listing-owner
 *
 * Preconditions:
 *   - e2e:seed has run.
 *   - venue-owner-julieta@local.test exists with role VENUE_OWNER.
 *   - la-parrilla-del-puerto is seeded and ACTIVE/PUBLIC.
 *   - Web and API servers are running (playwright.config webServer).
 *
 * @see SPEC-253 spec.md § AC-4
 * @see apps/web/src/components/listing/ListingEditor.client.tsx
 *   (ContactValues — includes website; SocialValues — includes linkedIn)
 * @see apps/e2e/fixtures/react19-input-helpers.ts
 */

import { expect, test } from '@playwright/test';
import { signInExistingUser } from '../../fixtures/api-helpers.ts';
import { seedCookieConsent } from '../../fixtures/browser-helpers.ts';
import { execSQL } from '../../fixtures/db-helpers.ts';
import {
    listingEditorUrl,
    saveListingEditor,
    waitForListingEditorHydration
} from '../../fixtures/listing-editor-helpers.ts';
import { setReactInputValue } from '../../fixtures/react19-input-helpers.ts';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

const WEB_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:4321';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:3001';

/**
 * Accessible name of the LinkedIn social input. Anchored at the start because
 * the kit appends an "(opcional)" hint to the label.
 */
const LINKEDIN_NAME = /^\s*linkedin\b/i;

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

/** Venue or experience owner whose venue editor is under test. */
const JULIETA = {
    email: 'venue-owner-julieta@local.test',
    password: 'Password123!'
} as const;

// ---------------------------------------------------------------------------
// Listing identifier
// ---------------------------------------------------------------------------

const VENUE_SLUG = 'la-parrilla-del-puerto';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Injects the Better Auth session cookies into the Playwright browser context.
 */
async function authenticateContext(
    context: import('@playwright/test').BrowserContext,
    sessionCookie: string
): Promise<void> {
    const parsed = sessionCookie.split('; ').map((part) => {
        const eqIdx = part.indexOf('=');
        const name = eqIdx === -1 ? part.trim() : part.slice(0, eqIdx).trim();
        const value = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
        return { name, value, url: WEB_URL };
    });
    await context.addCookies(parsed);
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('LISTING-OWNER-05: contact has a website; social includes linkedIn @p0 @listing-owner', () => {
    let venueId: string;

    test.beforeAll(async () => {
        const rows = await execSQL<{ id: string }>(
            'SELECT id FROM venues WHERE slug = $1 LIMIT 1',
            [VENUE_SLUG]
        );
        const row = rows[0];
        if (!row) {
            throw new Error(`Venue '${VENUE_SLUG}' not found — run e2e:seed first`);
        }
        venueId = row.id;
    });

    test.beforeEach(async ({ page }) => {
        // Dismiss the cookie-consent banner so its backdrop does not intercept
        // the editor's save-button click (the banner overlays the form).
        await seedCookieConsent(page);
    });

    test('contact section has a website input; social fieldset has linkedIn input', async ({
        page,
        context
    }) => {
        // ── Sign in as Julieta ───────────────────────────────────────────────
        const sessionCookie = await signInExistingUser(
            { email: JULIETA.email, password: JULIETA.password },
            { apiBaseUrl: API_URL, webBaseUrl: WEB_URL }
        );
        await authenticateContext(context, sessionCookie);

        // ── Open the venue editor's contact section ─────────────────────
        // HOS-1080: contact and social networks share ONE page (the same pairing
        // the accommodation editor's `contacto` route uses), so both assertions
        // below are about this one route. `…/editar/` is the hub and renders
        // neither fieldset.
        await page.goto(
            listingEditorUrl({
                webUrl: WEB_URL,
                vertical: 'venue',
                listingId: venueId,
                section: 'contacto'
            }),
            { waitUntil: 'load' }
        );

        // Wait for the React island to hydrate.
        //
        // HOS-371: #ce-type is server-rendered, so waiting for it to be VISIBLE
        // proves only that the HTML arrived — not that React attached anything.
        await waitForListingEditorHydration({ page });

        // ── Assertion 1: the contact section has exactly one website textbox ──
        // HOS-2773 restored the website field (SPEC-253 AC-4 had removed it).
        // The field kit names inputs through visible labels, so assert on the
        // accessible name — the check that survives any markup change.
        const websiteInput = page.getByRole('textbox', { name: /sitio web|website/i });
        await expect(websiteInput).toHaveCount(1);
        await expect(websiteInput).toBeEditable({ timeout: 5_000 });

        // ── Assertion 2: linkedIn input exists in the social fieldset ────
        // The shared contact component renders each social key as a kit field
        // with a visible label ("LinkedIn", plus an "(opcional)" hint), so the
        // input is reached by its accessible name, anchored at the start.
        const linkedInInput = page.getByRole('textbox', { name: LINKEDIN_NAME });
        await expect(linkedInInput).toBeVisible({ timeout: 10_000 });
        await expect(linkedInInput).toBeEditable({ timeout: 5_000 });
    });

    test('owner fills linkedIn in social section, PATCH succeeds, editor re-load shows persisted value', async ({
        page,
        context
    }) => {
        // HOS-2803 T-2.7: the snapshot and the restore belong to the ONE test
        // that writes linkedIn. They used to live in the describe's
        // beforeAll/afterAll, but under `fullyParallel` each worker runs its
        // own copy of those hooks: the worker that ran only the read-only test
        // above finished first and its afterAll deleted linkedIn between this
        // test's PATCH and its reload (CI run 49037909411, attempt 1: PATCH
        // 200 at 23:18:29.07, sibling test ended 23:18:29.17, reload read "").
        const before = await execSQL<{ linked_in: string | null }>(
            "SELECT social_networks ->> 'linkedIn' AS linked_in FROM venues WHERE id = $1",
            [venueId]
        );
        const originalLinkedIn = before[0]?.linked_in ?? null;
        try {
            await fillSaveAndReloadLinkedIn({ page, context });
        } finally {
            if (originalLinkedIn === null) {
                await execSQL(
                    "UPDATE venues SET social_networks = social_networks - 'linkedIn' WHERE id = $1",
                    [venueId]
                );
            } else {
                await execSQL(
                    "UPDATE venues SET social_networks = jsonb_set(COALESCE(social_networks, '{}'::jsonb), '{linkedIn}', $1::jsonb) WHERE id = $2",
                    [JSON.stringify(originalLinkedIn), venueId]
                );
            }
        }
    });

    /**
     * Fills linkedIn, saves, re-opens the contact section and asserts the
     * value persisted.
     */
    async function fillSaveAndReloadLinkedIn({
        page,
        context
    }: {
        readonly page: import('@playwright/test').Page;
        readonly context: import('@playwright/test').BrowserContext;
    }): Promise<void> {
        // ── Sign in as Julieta ───────────────────────────────────────────────
        const sessionCookie = await signInExistingUser(
            { email: JULIETA.email, password: JULIETA.password },
            { apiBaseUrl: API_URL, webBaseUrl: WEB_URL }
        );
        await authenticateContext(context, sessionCookie);

        // ── Open the editor's contact section (HOS-1080) ─────────────────────
        await page.goto(
            listingEditorUrl({
                webUrl: WEB_URL,
                vertical: 'venue',
                listingId: venueId,
                section: 'contacto'
            }),
            { waitUntil: 'load' }
        );

        // Wait for React hydration.
        //
        // HOS-371: this used to wait for #ce-type to be visible, which the SSR
        // HTML satisfies before hydration. Once the island began shipping TipTap
        // hydration stopped winning that race, `setReactInputValue` below wrote
        // into a node React was not listening to, and the form never went dirty
        // — the save button stayed disabled and this test failed in CI.
        await waitForListingEditorHydration({ page });

        // Fill the linkedIn input using the React 19 helper.
        const linkedInInput = page.getByRole('textbox', { name: LINKEDIN_NAME });
        await expect(linkedInInput).toBeVisible({ timeout: 10_000 });
        await expect(linkedInInput).toBeEditable({ timeout: 5_000 });

        const newLinkedInUrl = `https://linkedin.com/company/e2e-test-${Date.now()}`;
        await setReactInputValue(linkedInInput, newLinkedInUrl);

        const saved = await saveListingEditor({
            page,
            pathPattern: /\/protected\/venues\//
        });
        expect(saved.ok(), `PATCH failed: ${saved.status()} ${saved.url()}`).toBe(true);

        // ── Re-open the contact section: assert linkedIn is pre-filled ───────
        await page.goto(
            listingEditorUrl({
                webUrl: WEB_URL,
                vertical: 'venue',
                listingId: venueId,
                section: 'contacto'
            }),
            { waitUntil: 'load' }
        );

        // No hydration gate needed here: this only READS the persisted value,
        // which the SSR HTML already carries — nothing is typed into the form.
        const linkedInInputAfter = page.getByRole('textbox', { name: LINKEDIN_NAME });
        await expect(linkedInInputAfter).toBeVisible({ timeout: 10_000 });
        await expect(linkedInInputAfter).toHaveValue(newLinkedInUrl, { timeout: 10_000 });
    }
});
