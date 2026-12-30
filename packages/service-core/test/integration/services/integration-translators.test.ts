/**
 * HOS-2780 PR 2 against PostgreSQL: every table PR 2 activates captures its writes
 * (extras/061 with the new `active` flags) and the PRODUCTION translator turns the
 * captured fact into the expected contract event, reading real rows through the
 * production read port. AC-22 lives in integration-account-closure.test.ts.
 *
 * Each test runs in one rolled-back transaction. The relay itself only reads facts
 * of finished transactions (txid < xmin, covered by integration-relay-translate);
 * here the translator is called on the transaction's own facts, which is the same
 * code with the same read port, minus the commit.
 */
import {
    accommodationConversionModel,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    integrationEvents,
    partners,
    sql,
    users
} from '@repo/db';
import {
    INTEGRATION_ACTIVE_CAPTURE_TABLES,
    INTEGRATION_CAPTURED_TABLES,
    type IntegrationCapturedTableName,
    PublicationStatusEnum
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    type IntegrationEventDraft,
    insertIntegrationEvents
} from '../../../src/services/integration';
import {
    closeServiceTestPool,
    seedAccommodation,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers';
import {
    expectValid,
    factsOf,
    insertPlan,
    insertUser,
    production,
    translate
} from './integration-translators.kit';

afterAll(closeServiceTestPool);

describe('capture set (PR 2 + PR 3)', () => {
    it('activates users, the listing tables, partners, trial, the catalog and the billing tables', () => {
        expect([...INTEGRATION_ACTIVE_CAPTURE_TABLES].sort()).toEqual(
            [
                'accommodations',
                'addon_product',
                'billing_option',
                'covered_period',
                'experiences',
                'partners',
                'plan_version',
                'reconciliation_mark',
                'reconciliation_mark_payment',
                'refund',
                'subscription',
                'trial',
                'users',
                'venues'
            ].sort()
        );
        expect(Object.keys(production.registry).sort()).toEqual(
            [...INTEGRATION_ACTIVE_CAPTURE_TABLES].sort()
        );
    });
});

describe('several UPDATEs of one row in one transaction', () => {
    /** Translates every fact of the rows, stores the drafts and reads them back in seq order. */
    async function storeAndRead(input: {
        readonly tx: DrizzleClient;
        readonly rows: ReadonlyArray<{ table: IntegrationCapturedTableName; rowId: string }>;
    }) {
        const drafts: IntegrationEventDraft[] = [];
        for (const row of input.rows) drafts.push(...(await translate({ tx: input.tx, ...row })));
        await insertIntegrationEvents({ tx: input.tx, drafts });
        return input.tx
            .select({ type: integrationEvents.type, data: integrationEvents.data })
            .from(integrationEvents)
            .where(
                inArray(
                    integrationEvents.naturalKey,
                    drafts.map((draft) => draft.naturalKey)
                )
            )
            .orderBy(asc(integrationEvents.seq));
    }

    it('emits one event per change, so the last one in seq order carries the final state', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: two edits of the same user, listing and plan version in one transaction.
            const userId = await insertUser(tx);
            await tx.update(users).set({ lastName: 'Intermedio' }).where(eq(users.id, userId));
            await tx.update(users).set({ lastName: 'Final' }).where(eq(users.id, userId));
            const { accommodationId } = await seedAccommodation(tx);
            await tx.execute(
                sql`UPDATE accommodations SET name = 'Intermedio' WHERE id = ${accommodationId}`
            );
            await tx.execute(
                sql`UPDATE accommodations SET name = 'Final' WHERE id = ${accommodationId}`
            );
            const { planVersionId } = await insertPlan(tx);
            await tx.execute(
                sql`UPDATE plan_version SET current = false WHERE id = ${planVersionId}`
            );
            await tx.execute(
                sql`UPDATE plan_version SET current = true WHERE id = ${planVersionId}`
            );

            // Act
            const stored = await storeAndRead({
                tx,
                rows: [
                    { table: 'users', rowId: userId },
                    { table: 'accommodations', rowId: accommodationId },
                    { table: 'plan_version', rowId: planVersionId }
                ]
            });

            // Assert
            const last = (type: string) => stored.filter((row) => row.type === type).at(-1)?.data;
            expect(stored.filter((row) => row.type === 'user.updated')).toHaveLength(2);
            expect(last('user.updated')).toMatchObject({ lastName: 'Final' });
            expect(stored.filter((row) => row.type === 'listing.updated')).toHaveLength(2);
            expect(last('listing.updated')).toMatchObject({ name: 'Final' });
            expect(
                stored.filter((row) => row.type === 'catalog.changed').map((row) => row.data)
            ).toEqual([
                { reason: 'plan_published' },
                { reason: 'plan_retired' },
                { reason: 'plan_published' }
            ]);
        });
    });
});

describe('users', () => {
    it('INSERT → user.created; a name change → user.updated', async () => {
        await withServiceTestTransaction(async (tx) => {
            const id = await insertUser(tx);
            await tx.update(users).set({ lastName: 'Gómez' }).where(eq(users.id, id));

            const facts = await factsOf({ tx, table: 'users', rowId: id });
            expect(facts.map((fact) => fact.op)).toEqual(['INSERT', 'UPDATE']);
            expect(Object.keys(facts[0]?.new ?? {}).sort()).toEqual(
                [
                    ...INTEGRATION_CAPTURED_TABLES.users.keys,
                    ...INTEGRATION_CAPTURED_TABLES.users.watched
                ].sort()
            );

            const drafts = await translate({ tx, table: 'users', rowId: id });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual(['user.created', 'user.updated']);
            expect(drafts[0]?.data).toMatchObject({
                userId: id,
                email: `itr-${id}@example.com`,
                phones: { mobile: '+5493442555123', whatsapp: null, work: null, home: null },
                city: 'Colón',
                region: 'Entre Ríos'
            });
            expect(drafts[1]?.data).toMatchObject({ lastName: 'Gómez' });
        });
    });
});

describe('listing tables', () => {
    it('accommodations: created, then status_changed + updated with the destination city', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { accommodationId, userId } = await seedAccommodation(tx, {
                publicationStatus: PublicationStatusEnum.DRAFT
            });
            await tx.execute(
                sql`UPDATE accommodations SET publication_status = 'PUBLISHED', name = 'Renamed' WHERE id = ${accommodationId}`
            );

            const drafts = await translate({ tx, table: 'accommodations', rowId: accommodationId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual([
                'listing.created',
                'listing.status_changed',
                'listing.updated'
            ]);
            expect(drafts[1]?.subject).toEqual({ userId, vertical: 'accommodation' });
            expect(drafts[1]?.data).toMatchObject({
                listingId: accommodationId,
                ownerUserId: userId,
                name: 'Renamed',
                status: 'PUBLISHED',
                previousStatus: 'DRAFT',
                city: 'Seed Destination',
                destinationName: 'Seed Destination'
            });
            expect(String((drafts[1]?.data as { publicUrl: string }).publicUrl)).toContain(
                '/accommodation/'
            );
        });
    });

    it('a change of location or meeting_point alone captures no fact (not watched)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { accommodationId } = await seedAccommodation(tx);
            const { experienceId } = await seedExperience(tx);
            await tx.execute(
                sql`UPDATE accommodations SET location = '{"street":"Otra","number":"1"}'::jsonb WHERE id = ${accommodationId}`
            );
            await tx.execute(
                sql`UPDATE experiences SET meeting_point = 'Plaza principal' WHERE id = ${experienceId}`
            );
            const accommodationFacts = await factsOf({
                tx,
                table: 'accommodations',
                rowId: accommodationId
            });
            const experienceFacts = await factsOf({
                tx,
                table: 'experiences',
                rowId: experienceId
            });
            expect(accommodationFacts.map((fact) => fact.op)).toEqual(['INSERT']);
            expect(experienceFacts.map((fact) => fact.op)).toEqual(['INSERT']);
            expect(Object.keys(accommodationFacts[0]?.new ?? {})).not.toContain('location');
            expect(Object.keys(experienceFacts[0]?.new ?? {})).not.toContain('meeting_point');
        });
    });

    it.each([
        ['venues', 'venue'],
        ['experiences', 'experience']
    ] as const)('%s: INSERT → listing.created of vertical %s', async (table, vertical) => {
        await withServiceTestTransaction(async (tx) => {
            const rowId =
                table === 'venues'
                    ? (await seedVenue(tx)).venueId
                    : (await seedExperience(tx)).experienceId;
            const drafts = await translate({ tx, table, rowId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual(['listing.created']);
            expect(drafts[0]?.subject.vertical).toBe(vertical);
        });
    });
});

describe('partners', () => {
    it('INSERT → listing.created (DRAFT); approval → status_changed to PUBLISHED with the page', async () => {
        await withServiceTestTransaction(async (tx) => {
            const ownerId = await insertUser(tx);
            const [partner] = await tx
                .insert(partners)
                .values({
                    slug: `itr-${crypto.randomUUID()}`,
                    name: 'Bodega ITR',
                    ownerUserId: ownerId
                })
                .returning({ id: partners.id, slug: partners.slug });
            const partnerId = String(partner?.id);
            await tx
                .update(partners)
                .set({ contentApprovedAt: new Date() })
                .where(eq(partners.id, partnerId));

            const drafts = await translate({ tx, table: 'partners', rowId: partnerId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual([
                'listing.created',
                'listing.status_changed'
            ]);
            expect(drafts[1]?.data).toMatchObject({
                vertical: 'partner',
                status: 'PUBLISHED',
                previousStatus: 'DRAFT',
                publicUrl: `https://hospeda.test/es/partner/${partner?.slug}/`
            });
        });
    });
});

describe('trial', () => {
    it('INSERT active → trial.started; extension → trial.extended; expiry → trial.ended', async () => {
        await withServiceTestTransaction(async (tx) => {
            const userId = await insertUser(tx);
            const { planId, planVersionId } = await insertPlan(tx);
            const inserted = await tx.execute<{ id: string }>(
                sql`INSERT INTO trial (user_id, vertical, status, trial_plan_id, floor_entitlements_version_id,
                        floor_limits_version_id, floor_trial_plan_version_id, started_at, ends_at,
                        email_pseudonym, deadlines_version)
                    VALUES (${userId}, 'accommodation', 'TRIAL_ACTIVE', ${planId}, ${planVersionId},
                        ${planVersionId}, ${planVersionId}, '2026-12-03T09:00:00Z', '2027-01-02T09:00:00Z',
                        ${'a'.repeat(64)}, 1)
                    RETURNING id`
            );
            const trialId = String(inserted.rows[0]?.id);
            await tx.execute(
                sql`UPDATE trial SET ends_at = '2027-01-16T09:00:00Z' WHERE id = ${trialId}`
            );
            await tx.execute(sql`UPDATE trial SET status = 'TRIAL_EXPIRED' WHERE id = ${trialId}`);

            const drafts = await translate({ tx, table: 'trial', rowId: trialId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual([
                'trial.started',
                'trial.extended',
                'trial.ended'
            ]);
            expect(drafts[2]?.data).toEqual({
                trialId,
                outcome: 'expired',
                endedAt: '2027-01-16T09:00:00.000Z'
            });
            expect(drafts[0]?.subject).toEqual({ userId, vertical: 'accommodation' });
        });
    });
});

describe('catalog tables', () => {
    it('plan_version, billing_option and addon_product → catalog.changed reasons', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { planVersionId, billingOptionId } = await insertPlan(tx, 'venue');
            await tx.execute(
                sql`UPDATE billing_option SET amount = 180000 WHERE id = ${billingOptionId}`
            );
            await tx.execute(
                sql`UPDATE plan_version SET current = false WHERE id = ${planVersionId}`
            );
            const addon = await tx.execute<{ id: string }>(
                sql`INSERT INTO addon (slug, name) VALUES (${`itr-${crypto.randomUUID().slice(0, 8)}`}, 'Addon ITR') RETURNING id`
            );
            const addonId = String(addon.rows[0]?.id);
            const version = await tx.execute<{ id: string }>(
                sql`INSERT INTO addon_version (addon_id, validity, validity_days, scope_type)
                    VALUES (${addonId}, 'FIXED_DAYS', 30, 'USER') RETURNING id`
            );
            const product = await tx.execute<{ id: string }>(
                sql`INSERT INTO addon_product (version_id, addon_id, price, currency, charge_kind, compatible_verticals)
                    VALUES (${String(version.rows[0]?.id)}, ${addonId}, 100, 'ARS', 'UNA_VEZ', ARRAY['accommodation'])
                    RETURNING id`
            );
            const productId = String(product.rows[0]?.id);
            await tx.execute(
                sql`UPDATE addon_product SET retired_at = now() WHERE id = ${productId}`
            );

            const versionDrafts = await translate({
                tx,
                table: 'plan_version',
                rowId: planVersionId
            });
            const optionDrafts = await translate({
                tx,
                table: 'billing_option',
                rowId: billingOptionId
            });
            const productDrafts = await translate({ tx, table: 'addon_product', rowId: productId });
            for (const drafts of [versionDrafts, optionDrafts, productDrafts]) expectValid(drafts);

            expect(versionDrafts.map((draft) => draft.data)).toEqual([
                { reason: 'plan_published' },
                { reason: 'plan_retired' }
            ]);
            expect(optionDrafts.map((draft) => draft.data)).toEqual([
                { reason: 'price_set' },
                { reason: 'price_set' }
            ]);
            expect(optionDrafts[0]?.subject).toEqual({ userId: null, vertical: 'venue' });
            expect(productDrafts.map((draft) => draft.data)).toEqual([
                { reason: 'addon_published' },
                { reason: 'addon_retired' }
            ]);
        });
    });
});

describe('an accommodation joined to another one (HOS-4054)', () => {
    it('is ARCHIVED for the CRM, though the capture does not carry its deletion', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { accommodationId, userId } = await seedAccommodation(tx);
            const row = { table: 'accommodations', rowId: accommodationId } as const;
            await tx.execute(
                sql`UPDATE accommodations SET publication_status = 'PUBLISHED' WHERE id = ${accommodationId}`
            );
            const before = await translate({ tx, ...row });

            await accommodationConversionModel.retireSource(
                { accommodationId, retiredById: userId, retiredAt: new Date() },
                tx
            );

            const fact = (await factsOf({ tx, ...row })).at(-1);
            expect(fact?.new).toMatchObject({ publication_status: 'PUBLISHED' });
            expect(fact?.new).not.toHaveProperty('deleted_at');
            const drafts = (await translate({ tx, ...row })).slice(before.length);
            expectValid(drafts);
            expect(drafts.map(({ type, data }) => ({ type, data }))).toMatchObject([
                {
                    type: 'listing.status_changed',
                    data: { status: 'ARCHIVED', previousStatus: 'PUBLISHED', publicUrl: null }
                },
                { type: 'listing.updated', data: { status: 'ARCHIVED', publicUrl: null } }
            ]);
        });
    });
});
