/**
 * GUEST-14 — A past event edition keeps its page (HOS-3086).
 *
 * The event detail page answers 301 only when the edition names a published
 * successor; every other past edition must keep answering 200 with its own
 * content and stay indexable (HOS-3081 decides `noindex` only for an
 * untranslated locale, and `es` is the source locale).
 *
 * Preconditions: the E2E seed includes the `example` events. That seed shifts
 * every event date into the future (`shiftEventDateToFuture`), so the suite
 * has NO seeded past edition. `beforeAll` therefore copies the seeded
 * `carnaval-del-pais-2026` row (keeping its author, organizer, location and
 * translations) into fresh rows with their own slugs and a past date. Fresh
 * slugs keep any earlier response for the seeded event out of the picture.
 * Actor: anonymous guest. Cleanup: `afterAll` deletes the copies.
 */

import { expect, test } from '@playwright/test';
import { execSQL } from '../../fixtures/db-helpers.ts';

const WEB_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:18321';
const SOURCE_SLUG = 'carnaval-del-pais-2026';
const RUN = Date.now().toString(36);
const PAST_SLUG = `e2e-hos3086-past-${RUN}`;
const LINKED_SLUG = `e2e-hos3086-linked-${RUN}`;
const SUCCESSOR_SLUG = `e2e-hos3086-successor-${RUN}`;
const PAST_NAME = `Edición pasada E2E ${RUN}`;

const PAST_DATE = { start: '2024-04-10T20:00:00-03:00', end: '2024-04-12T02:00:00-03:00' };
const FUTURE_DATE = { start: '2099-04-10T20:00:00-03:00', end: '2099-04-12T02:00:00-03:00' };

/**
 * Copies the seeded source event into a new row. Every column is copied
 * through `jsonb_populate_record`, so a column added later still gets the
 * source's value instead of breaking the insert.
 */
async function copySourceEvent(input: {
    readonly slug: string;
    readonly name: string;
    readonly date: { readonly start: string; readonly end: string };
    readonly successorId: string | null;
}): Promise<string> {
    const [row] = await execSQL<{ id: string }>(
        `INSERT INTO events
         SELECT (jsonb_populate_record(
             NULL::events,
             to_jsonb(e) || jsonb_build_object(
                 'id', gen_random_uuid(),
                 'slug', $2::text,
                 'name', $3::text,
                 'date', $4::jsonb,
                 'succeeded_by_event_id', $5::uuid,
                 'created_at', now(),
                 'updated_at', now()
             )
         )).*
         FROM events e
         WHERE e.slug = $1 AND e.deleted_at IS NULL
         RETURNING id`,
        [SOURCE_SLUG, input.slug, input.name, JSON.stringify(input.date), input.successorId]
    );
    if (!row) throw new Error(`E2E seed must include the example event ${SOURCE_SLUG}`);
    return row.id;
}

test.describe('GUEST-14: past event detail @guest @discovery @seo', () => {
    test.beforeAll(async () => {
        const [source] = await execSQL<{
            moderation_state: string;
            visibility: string;
            lifecycle_state: string;
        }>(
            `SELECT moderation_state, visibility, lifecycle_state FROM events
             WHERE slug = $1 AND deleted_at IS NULL`,
            [SOURCE_SLUG]
        );
        if (!source) throw new Error(`E2E seed must include the example event ${SOURCE_SLUG}`);
        // The copies inherit these; a seed change that unpublishes the source
        // must fail here with its cause, not as a 404 below.
        expect(source).toEqual({
            moderation_state: 'APPROVED',
            visibility: 'PUBLIC',
            lifecycle_state: 'ACTIVE'
        });

        await copySourceEvent({
            slug: PAST_SLUG,
            name: PAST_NAME,
            date: PAST_DATE,
            successorId: null
        });
        const successorId = await copySourceEvent({
            slug: SUCCESSOR_SLUG,
            name: `Edición siguiente E2E ${RUN}`,
            date: FUTURE_DATE,
            successorId: null
        });
        await copySourceEvent({
            slug: LINKED_SLUG,
            name: `Edición enlazada E2E ${RUN}`,
            date: PAST_DATE,
            successorId
        });
    });

    test.afterAll(async () => {
        // Predecessors first: the successor link is a foreign key.
        await execSQL('DELETE FROM events WHERE slug = ANY($1::text[])', [
            [PAST_SLUG, LINKED_SLUG]
        ]);
        await execSQL('DELETE FROM events WHERE slug = $1', [SUCCESSOR_SLUG]);
    });

    test('a past edition with no successor answers 200 with its own, indexable content', async ({
        page
    }) => {
        // Act
        const response = await page.goto(`${WEB_URL}/es/eventos/${PAST_SLUG}/`);

        // Assert: the page itself, not a redirect or an error page.
        expect(response?.status()).toBe(200);
        expect(new URL(page.url()).pathname).toBe(`/es/eventos/${PAST_SLUG}/`);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(PAST_NAME);
        const robots = page.locator('meta[name="robots"]');
        await expect(robots).toHaveCount(1);
        await expect(robots).toHaveAttribute('content', /^index,/);
        await expect(robots).not.toHaveAttribute('content', /noindex/);
    });

    test('a past edition that names a published successor answers 301 to it', async ({
        request
    }) => {
        // Act
        const response = await request.get(`${WEB_URL}/es/eventos/${LINKED_SLUG}/`, {
            maxRedirects: 0
        });

        // Assert
        expect(response.status()).toBe(301);
        expect(new URL(response.headers().location ?? '', WEB_URL).pathname).toBe(
            `/es/eventos/${SUCCESSOR_SLUG}/`
        );
    });
});
