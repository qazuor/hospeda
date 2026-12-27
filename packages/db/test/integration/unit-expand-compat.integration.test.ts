/**
 * Integration test: the previous version of the code still writes on the expanded schema
 * (HOS-4011, AC-22.3).
 *
 * During the deploy the old code runs against the new database. Its upserts are copied
 * here as LITERAL SQL, with none of the new columns, and run WITH the old unique indexes.
 * Do not replace them with calls to the models: the models change later, and the test would
 * stop proving the old version. Deleted together with the old indexes in U14.9.
 */
import { eq } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accommodations, destinations, users } from '../../src/schemas/index.ts';
import { closeTestPool, getTestDb, getTestPool } from './helpers.ts';
import { type SeededOwner, seedListing, seedOwner } from './support/accommodation-units.ts';

/** `AccommodationOccupancyModel.batchUpsertManual` / `reconcileSync`. */
const OLD_OCCUPANCY_INSERT = `
    INSERT INTO accommodation_occupancy
        (accommodation_id, date, is_blocked, source, external_event_id, note, created_by_id,
         created_at, updated_at)
    VALUES ($1, '2027-01-10', true, 'MANUAL', NULL, NULL, $2, now(), now())
    ON CONFLICT (accommodation_id, date, source) DO NOTHING
    RETURNING id`;

/** `AccommodationCalendarSyncModel.upsertConnection`. */
const OLD_SYNC_UPSERT = `
    INSERT INTO accommodation_calendar_sync
        (accommodation_id, provider, external_calendar_id, access_token_ciphertext,
         access_token_iv, access_token_auth_tag, last_sync_status, is_active, created_by_id,
         created_at, updated_at)
    VALUES ($1, 'GOOGLE_CALENDAR', $3, 'opaque', 'opaque', 'opaque', 'PENDING', true, $2,
        now(), now())
    ON CONFLICT (accommodation_id, provider) DO UPDATE SET
        external_calendar_id = excluded.external_calendar_id,
        sync_token = NULL,
        last_sync_status = 'PENDING',
        last_error_message = NULL,
        is_active = true,
        updated_at = now()
    RETURNING id, external_calendar_id, unit_id`;

/** `issueCalendarExport` of apps/api. */
const OLD_EXPORT_UPSERT = `
    INSERT INTO accommodation_calendar_export
        (accommodation_id, owner_id, token_digest, issued_at, rotated_at)
    VALUES ($1, $2, $3, now(), now())
    ON CONFLICT (accommodation_id) DO UPDATE SET
        owner_id = excluded.owner_id,
        token_digest = excluded.token_digest,
        revoked_at = NULL,
        rotated_at = now(),
        updated_at = now()
    RETURNING id, token_digest, unit_id`;

describe('the previous code on the expanded schema (AC-22.3)', () => {
    let owner: SeededOwner;
    let accommodationId: string;

    beforeEach(async () => {
        const db = getTestDb();
        owner = await seedOwner({ db });
        accommodationId = await seedListing({ db, owner, family: 'SINGLE' });
    });

    afterEach(async () => {
        const db = getTestDb();
        await db.delete(accommodations).where(eq(accommodations.id, accommodationId));
        await db.delete(users).where(eq(users.id, owner.ownerId));
        await db.delete(destinations).where(eq(destinations.id, owner.destinationId));
    });

    afterAll(async () => {
        await closeTestPool();
    });

    it('writes occupancy, and skips the day that is already taken', async () => {
        const params = [accommodationId, owner.ownerId];
        const first = await getTestPool().query(OLD_OCCUPANCY_INSERT, params);
        const second = await getTestPool().query(OLD_OCCUPANCY_INSERT, params);
        expect([first.rowCount, second.rowCount]).toEqual([1, 0]);
    });

    it('connects a calendar, and reconnecting rewrites the same row', async () => {
        const params = [accommodationId, owner.ownerId];
        const first = await getTestPool().query(OLD_SYNC_UPSERT, [...params, 'one']);
        const second = await getTestPool().query(OLD_SYNC_UPSERT, [...params, 'two']);
        expect(second.rows).toEqual([
            { id: first.rows[0].id, external_calendar_id: 'two', unit_id: null }
        ]);
    });

    it('issues an export, and regenerating it rewrites the same row', async () => {
        const params = [accommodationId, owner.ownerId];
        const digests = [crypto.randomUUID(), crypto.randomUUID()];
        const first = await getTestPool().query(OLD_EXPORT_UPSERT, [...params, digests[0]]);
        const second = await getTestPool().query(OLD_EXPORT_UPSERT, [...params, digests[1]]);
        expect(second.rows).toEqual([
            { id: first.rows[0].id, token_digest: digests[1], unit_id: null }
        ]);
    });

    it('settles two simultaneous inserts of one occupancy without an error', async () => {
        const params = [accommodationId, owner.ownerId];
        const [one, two]: PoolClient[] = await Promise.all([
            getTestPool().connect(),
            getTestPool().connect()
        ]);
        if (!one || !two) throw new Error('Failed to open two connections');
        try {
            await one.query('BEGIN');
            await two.query('BEGIN');
            const first = await one.query(OLD_OCCUPANCY_INSERT, params);
            // Waits for the first transaction, then resolves the conflict.
            const pending = two.query(OLD_OCCUPANCY_INSERT, params);
            await one.query('COMMIT');
            const second = await pending;
            await two.query('COMMIT');
            expect([first.rowCount, second.rowCount]).toEqual([1, 0]);
        } finally {
            one.release();
            two.release();
        }
    });
});
