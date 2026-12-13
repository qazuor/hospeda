/**
 * @fileoverview
 * Integration tests for `0204-hos-2709-venue-whatsapp-signed-in-only` (HOS-2709).
 *
 * Runs against a scratch database built for this file (`hospeda_it_hos2709_vwa`,
 * migrated, dropped afterwards), with the rollback-isolation idiom: the SQL is what
 * has to be proven. A `PUBLIC` venue becomes `LOGGED_IN_ONLY`; an
 * unset venue with a number becomes `LOGGED_IN_ONLY`; an unset venue with no
 * number or with a blank number (any whitespace `trim()` strips), and a venue
 * already `LOGGED_IN_ONLY`, are left alone; a second run changes nothing.
 */
import type { DrizzleClient } from '@repo/db';
import { destinations, eq, inArray, users, venues } from '@repo/db';
import {
    DestinationTypeEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueTypeEnum,
    VenueWhatsappVisibilityEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0204-hos-2709-venue-whatsapp-signed-in-only.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { scratchDatabase } from '../integration/support/scratch-database.js';

const PREFIX = 'zzz-test-hos2709-';

/** Sentinel thrown at the end of every isolated test to force a rollback. */
class RollbackSignal extends Error {
    constructor() {
        super('RollbackSignal');
        this.name = 'RollbackSignal';
    }
}

const database = scratchDatabase({ name: 'hospeda_it_hos2709_vwa' });
let pool: Pool;
let db: DrizzleClient;

/** Runs `fn` inside a transaction that ALWAYS rolls back. */
async function withRollback(fn: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    try {
        await db.transaction(async (tx) => {
            await fn(tx);
            throw new RollbackSignal();
        });
    } catch (error) {
        if (error instanceof RollbackSignal) return;
        throw error;
    }
}

/** Builds the migration ctx against a transaction-scoped client. */
function buildCtx(tx: DrizzleClient, actorId: string): SeedMigrationCtx {
    const actor: Actor = { id: actorId, roles: [RoleEnum.SUPER_ADMIN], permissions: [] };
    return { db: tx, actor, models: {}, services: {}, helpers: {} } as unknown as SeedMigrationCtx;
}

type Fixture = {
    readonly ownerId: string;
    readonly publicWithNumber: string;
    readonly loggedInWithNumber: string;
    readonly unsetWithNumber: string;
    readonly unsetNoNumber: string;
    readonly unsetBlankNumber: string;
    readonly unsetWhitespaceNumber: string;
};

/** Inserts an owner, a destination and six venues covering every case. */
async function insertVenues(tx: DrizzleClient): Promise<Fixture> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const [owner] = await tx
        .insert(users)
        .values({ email: `${PREFIX}owner-${suffix}@example.test` })
        .returning({ id: users.id });
    const [destination] = await tx
        .insert(destinations)
        .values({
            destinationType: DestinationTypeEnum.CITY,
            path: `${PREFIX}${suffix}`,
            slug: `${PREFIX}destination-${suffix}`,
            name: 'HOS-2709 destination',
            summary: 'HOS-2709 fixture destination.',
            description: 'HOS-2709 fixture destination, rolled back after the test.',
            location: { country: 'AR', state: 'Entre Rios', city: 'Concepcion del Uruguay' }
        } as typeof destinations.$inferInsert)
        .returning({ id: destinations.id });
    if (!owner || !destination) throw new Error('Failed to insert owner/destination');

    const number = '+54 9 343 7654321';
    const make = async (
        key: string,
        contactInfo: Record<string, string> | null,
        whatsappVisibility: VenueWhatsappVisibilityEnum | null
    ): Promise<string> => {
        const [row] = await tx
            .insert(venues)
            .values({
                slug: `${PREFIX}${key}-${suffix}`,
                name: 'HOS-2709 venue',
                summary: 'HOS-2709 fixture.',
                description: 'HOS-2709 fixture venue, rolled back after the test.',
                type: VenueTypeEnum.RESTAURANT,
                businessLines: ['food'],
                ownerId: owner.id,
                destinationId: destination.id,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                inactiveSince: new Date(),
                deadlinesVersion: 1,
                contactInfo,
                whatsappVisibility
            } as typeof venues.$inferInsert)
            .returning({ id: venues.id });
        if (!row) throw new Error('Failed to insert venue');
        return row.id;
    };

    return {
        ownerId: owner.id,
        publicWithNumber: await make(
            'public',
            { whatsapp: number },
            VenueWhatsappVisibilityEnum.PUBLIC
        ),
        loggedInWithNumber: await make(
            'loggedin',
            { whatsapp: number },
            VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY
        ),
        unsetWithNumber: await make('unset', { whatsapp: number }, null),
        unsetNoNumber: await make('nonumber', { mobilePhone: '+54 9 343 1111111' }, null),
        unsetBlankNumber: await make('blank', { whatsapp: '   ' }, null),
        unsetWhitespaceNumber: await make('tabs', { whatsapp: '\t \n' }, null)
    };
}

/** Reads the stored visibility of the given venues. */
async function visibilityOf(
    tx: DrizzleClient,
    ids: readonly string[]
): Promise<Record<string, VenueWhatsappVisibilityEnum | null>> {
    const rows = await tx
        .select({ id: venues.id, visibility: venues.whatsappVisibility })
        .from(venues)
        .where(inArray(venues.id, [...ids]));
    return Object.fromEntries(rows.map((row) => [row.id, row.visibility ?? null]));
}

describe('0204-hos-2709-venue-whatsapp-signed-in-only', () => {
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

    it('moves PUBLIC rows and unset rows with a number, and nothing else', async () => {
        await withRollback(async (tx) => {
            const fx = await insertVenues(tx);
            const ids = [
                fx.publicWithNumber,
                fx.loggedInWithNumber,
                fx.unsetWithNumber,
                fx.unsetNoNumber,
                fx.unsetBlankNumber,
                fx.unsetWhitespaceNumber
            ];

            const result = await migration.up(buildCtx(tx, fx.ownerId));
            const after = await visibilityOf(tx, ids);

            expect(after[fx.publicWithNumber]).toBe(VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY);
            expect(after[fx.loggedInWithNumber]).toBe(VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY);
            expect(after[fx.unsetWithNumber]).toBe(VenueWhatsappVisibilityEnum.LOGGED_IN_ONLY);
            expect(after[fx.unsetNoNumber]).toBeNull();
            expect(after[fx.unsetBlankNumber]).toBeNull();
            expect(after[fx.unsetWhitespaceNumber]).toBeNull();
            expect(result.counts?.wasPublic).toBeGreaterThanOrEqual(1);
            expect(result.counts?.wasUnset).toBeGreaterThanOrEqual(1);
        });
    });

    it('leaves no PUBLIC venue behind and a second run changes nothing', async () => {
        await withRollback(async (tx) => {
            const fx = await insertVenues(tx);
            const ctx = buildCtx(tx, fx.ownerId);

            await migration.up(ctx);
            const second = await migration.up(ctx);

            const stillPublic = await tx
                .select({ id: venues.id })
                .from(venues)
                .where(eq(venues.whatsappVisibility, VenueWhatsappVisibilityEnum.PUBLIC));
            expect(stillPublic).toHaveLength(0);
            expect(second.counts).toEqual({ wasPublic: 0, wasUnset: 0 });
        });
    });
});
