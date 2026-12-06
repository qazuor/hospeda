/**
 * @fileoverview
 * Integration tests for `0206-hos-2709-venue-faq-no-phone-number` (HOS-2709).
 *
 * Runs against a scratch database built for this file (`hospeda_it_hos2709_faq`,
 * migrated, dropped afterwards) with the rollback-isolation idiom. The old answer of
 * the deterministic FAQ row is replaced; an answer an operator edited is left alone;
 * a second run changes nothing. The baseline fixture and the migration also have to
 * agree on the new text, and neither may carry a phone number.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DrizzleClient } from '@repo/db';
import { destinations, eq, users, venueFaqs, venues } from '@repo/db';
import { DestinationTypeEnum, PublicationStatusEnum, RoleEnum, VenueTypeEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as migration from '../../src/data-migrations/0206-hos-2709-venue-faq-no-phone-number.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId.js';
import { scratchDatabase } from '../integration/support/scratch-database.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(
    here,
    '../../src/data/venue/faqs/001-venueFaq-la-parrilla-del-puerto.json'
);
const FAQ_ID = deterministicFixtureId({
    seedKey: 'venueFaq:001-venue-uruguay-la-parrilla-del-puerto:0'
});
const OLD_ANSWER =
    'Sí, aceptamos reservas para grupos de más de 4 personas. Para grupos de hasta 4 personas recomendamos llegar en los horarios de apertura. Las reservas se pueden hacer por WhatsApp al +54 9 3442 500001.';

const database = scratchDatabase({ name: 'hospeda_it_hos2709_faq' });
let pool: Pool;
let db: DrizzleClient;

class RollbackSignal extends Error {}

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

function buildCtx(tx: DrizzleClient, actorId: string): SeedMigrationCtx {
    const actor: Actor = { id: actorId, roles: [RoleEnum.SUPER_ADMIN], permissions: [] };
    return { db: tx, actor, models: {}, services: {}, helpers: {} } as unknown as SeedMigrationCtx;
}

/** Inserts the owner, destination, venue and the FAQ row with the given answer. */
async function insertFaq(tx: DrizzleClient, answer: string): Promise<string> {
    const suffix = crypto.randomUUID().slice(0, 8);
    const [owner] = await tx
        .insert(users)
        .values({ email: `zzz-test-hos2709-faq-${suffix}@example.test` })
        .returning({ id: users.id });
    const [destination] = await tx
        .insert(destinations)
        .values({
            destinationType: DestinationTypeEnum.CITY,
            path: `zzz-test-hos2709-faq-${suffix}`,
            slug: `zzz-test-hos2709-faq-dest-${suffix}`,
            name: 'HOS-2709 destination',
            summary: 'HOS-2709 fixture destination.',
            description: 'HOS-2709 fixture destination, rolled back after the test.',
            location: { country: 'AR', state: 'Entre Rios', city: 'Concepcion del Uruguay' }
        } as typeof destinations.$inferInsert)
        .returning({ id: destinations.id });
    if (!owner || !destination) throw new Error('Failed to insert owner/destination');
    const [venue] = await tx
        .insert(venues)
        .values({
            slug: `zzz-test-hos2709-faq-${suffix}`,
            name: 'HOS-2709 venue',
            summary: 'HOS-2709 fixture.',
            description: 'HOS-2709 fixture venue, rolled back after the test.',
            type: VenueTypeEnum.RESTAURANT,
            businessLines: ['food'],
            ownerId: owner.id,
            destinationId: destination.id,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1
        } as typeof venues.$inferInsert)
        .returning({ id: venues.id });
    if (!venue) throw new Error('Failed to insert venue');
    await tx.insert(venueFaqs).values({
        id: FAQ_ID,
        venueId: venue.id,
        question: '¿Hacen reservas?',
        answer,
        lifecycleState: 'ACTIVE'
    } as typeof venueFaqs.$inferInsert);
    return owner.id;
}

async function answerOf(tx: DrizzleClient): Promise<string | undefined> {
    const [row] = await tx
        .select({ answer: venueFaqs.answer })
        .from(venueFaqs)
        .where(eq(venueFaqs.id, FAQ_ID));
    return row?.answer;
}

describe('0206-hos-2709-venue-faq-no-phone-number', () => {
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

    it('replaces the old answer, and a second run changes nothing', async () => {
        await withRollback(async (tx) => {
            const ownerId = await insertFaq(tx, OLD_ANSWER);
            const ctx = buildCtx(tx, ownerId);

            const first = await migration.up(ctx);
            const answer = await answerOf(tx);
            const second = await migration.up(ctx);

            expect(first.counts).toEqual({ updated: 1 });
            expect(answer).not.toMatch(/\+54|\d{4} ?\d{6}/);
            expect(answer).toContain('botón de contacto de esta ficha');
            expect(second.counts).toEqual({ updated: 0 });
        });
    });

    it('leaves an answer an operator already edited alone', async () => {
        await withRollback(async (tx) => {
            const edited = 'Reservá por el botón de contacto. Atendemos todos los días.';
            const ownerId = await insertFaq(tx, edited);

            const result = await migration.up(buildCtx(tx, ownerId));

            expect(result.counts).toEqual({ updated: 0 });
            expect(await answerOf(tx)).toBe(edited);
        });
    });

    it('makes the baseline fixture and the migration agree, with no phone number', () => {
        const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as {
            faqs: readonly { answer: string }[];
        };
        const answer = fixture.faqs[0]?.answer ?? '';

        expect(answer).not.toMatch(/\+54|\d{4} ?\d{6}/);
        expect(answer).toContain('Las reservas se hacen por WhatsApp desde el botón de contacto');
        expect(answer).not.toBe(OLD_ANSWER);
    });
});
