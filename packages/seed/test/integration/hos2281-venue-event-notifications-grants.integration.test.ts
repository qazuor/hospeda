/**
 * HOS-2281 against a real migrated PostgreSQL database: every target plan version,
 * idempotency, the venue trial left without rows, and a conflicting limit left untouched.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS
} from '../../src/catalog/next-version-entitlements.js';
import { up } from '../../src/data-migrations/0245-hos-2281-venue-event-notifications-grants.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2281_notices' });
const LIMIT_KEY = 'max_venue_event_notifications_per_month';
let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

const run = () =>
    db.transaction(async (tx) => up({ db: tx } as unknown as Parameters<typeof up>[0]));

async function targetVersions() {
    const { rows } = await pool.query<{ version_id: string; slug: string }>(
        `SELECT pv.id AS version_id, p.slug
           FROM plan_version pv JOIN plan p ON p.id = pv.plan_id AND p.vertical = pv.vertical
          WHERE pv.vertical = 'venue' AND p.slug IN ('venue-basico', 'venue-pro', 'venue-premium', 'trial')`
    );
    return rows;
}

async function entitlementCount(versionId: string, key: string): Promise<number> {
    const { rows } = await pool.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM plan_version_entitlement WHERE plan_version_id = $1 AND key = $2',
        [versionId, key]
    );
    return Number(rows[0]?.count ?? 0);
}

async function limitValues(versionId: string): Promise<number[]> {
    const { rows } = await pool.query<{ value: number }>(
        'SELECT value FROM plan_version_limit WHERE plan_version_id = $1 AND key = $2',
        [versionId, LIMIT_KEY]
    );
    return rows.map(({ value }) => value);
}

describe('0245 — venue follower-notice grants on a real database', () => {
    it('grants every version, preserves a conflict, and inserts zero on the second run', async () => {
        // Arrange
        const targets = await targetVersions();
        expect(targets.length).toBeGreaterThanOrEqual(4);
        const conflictVersion = targets.find(({ slug }) => slug === 'venue-pro')?.version_id;
        expect(conflictVersion).toBeDefined();
        if (!conflictVersion) throw new Error('Missing venue-pro version');
        const basicoVersions = targets.filter(({ slug }) => slug === 'venue-basico');
        const trialVersions = targets.filter(({ slug }) => slug === 'trial');
        const trialEntitlementsBefore = await Promise.all(
            trialVersions.map(({ version_id }) =>
                entitlementCount(version_id, 'venue_event_notifications')
            )
        );
        await db.transaction(async (tx) => {
            await tx.execute(
                sql`select set_config('hospeda.catalog_additive_grant', 'HOS-2281-TEST', true)`
            );
            await tx.execute(sql`
                insert into plan_version_limit (id, plan_version_id, key, value)
                select gen_random_uuid(), ${conflictVersion}::uuid, ${LIMIT_KEY}::text, 7
                where not exists (
                    select 1 from plan_version_limit
                    where plan_version_id = ${conflictVersion}::uuid and key = ${LIMIT_KEY}::text
                )
            `);
        });

        // Act
        const first = await run();
        const second = await run();

        // Assert
        for (const {
            vertical: _vertical,
            slug,
            key
        } of PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS) {
            const versions = targets.filter((target) => target.slug === slug);
            expect(versions.length).toBeGreaterThan(0);
            for (const { version_id } of versions) {
                expect(await entitlementCount(version_id, key)).toBe(1);
            }
        }
        for (const { slug, limit } of PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS) {
            for (const { version_id } of targets.filter((target) => target.slug === slug)) {
                const expected = version_id === conflictVersion ? 7 : limit.value;
                expect(await limitValues(version_id)).toEqual([expected]);
            }
        }
        const granted = targets.filter(
            ({ slug }) => slug === 'venue-pro' || slug === 'venue-premium'
        );
        const countOf = (slug: string) => targets.filter((target) => target.slug === slug).length;
        expect(first.counts).toEqual({
            versionsGranted: granted.length,
            entitlementsInserted: countOf('venue-pro') + countOf('venue-premium'),
            limitsInserted: granted.length - 1,
            conflicts: 1
        });
        for (const { version_id } of trialVersions) {
            expect(await limitValues(version_id)).toEqual([]);
        }
        for (const { version_id } of basicoVersions) {
            expect(await limitValues(version_id)).toEqual([]);
            expect(await entitlementCount(version_id, 'venue_event_notifications')).toBe(0);
        }
        expect(second.counts).toEqual({
            versionsGranted: 0,
            entitlementsInserted: 0,
            limitsInserted: 0,
            conflicts: 1
        });
        expect(
            await Promise.all(
                trialVersions.map(({ version_id }) =>
                    entitlementCount(version_id, 'venue_event_notifications')
                )
            )
        ).toEqual(trialEntitlementsBefore);
    });
});
