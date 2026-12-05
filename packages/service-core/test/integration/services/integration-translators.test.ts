/**
 * HOS-2780 PR 2 against PostgreSQL: every table PR 2 activates captures its writes
 * (extras/061 with the new `active` flags) and the PRODUCTION translator turns the
 * captured fact into the expected contract event, reading real rows through the
 * production read port. Plus AC-22 end to end: the closure UPDATE becomes
 * `account.closed`, later facts of the closed owner drop personal fields, and the
 * owner's past events are pseudonymised by the closure transaction.
 *
 * Each test runs in one rolled-back transaction. The relay itself only reads facts
 * of finished transactions (txid < xmin, covered by integration-relay-translate);
 * here the translator is called on the transaction's own facts, which is the same
 * code with the same read port, minus the commit.
 */
import {
    accountClosureModel,
    and,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    integrationEvents,
    integrationFacts,
    partners,
    sql,
    users
} from '@repo/db';
import {
    INTEGRATION_ACTIVE_CAPTURE_TABLES,
    INTEGRATION_CAPTURED_TABLES,
    INTEGRATION_EVENT_DATA_SCHEMAS,
    INTEGRATION_EVENT_VERSION,
    type IntegrationCapturedTableName,
    IntegrationEventSchema,
    PublicationStatusEnum
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    type IntegrationFact,
    insertIntegrationEvents,
    pseudonymiseIntegrationEventsOfUser
} from '../../../src/services/integration';
import {
    closeServiceTestPool,
    seedAccommodation,
    seedExperience,
    seedVenue,
    withServiceTestTransaction
} from './helpers';

afterAll(closeServiceTestPool);

const production = createIntegrationTranslatorRegistry({
    listingPublicUrl: ({ vertical, slug }) => `https://hospeda.test/es/${vertical}/${slug}/`,
    partnerHasPublicPage: async () => true
});

/** The facts the transaction captured for one row, in capture order. */
async function factsOf(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
}): Promise<readonly IntegrationFact[]> {
    const rows = await input.tx
        .select({
            id: integrationFacts.id,
            txid: sql<string>`${integrationFacts.txid}::text`,
            tableName: integrationFacts.tableName,
            op: integrationFacts.op,
            rowId: integrationFacts.rowId,
            old: integrationFacts.old,
            new: integrationFacts.new,
            capturedAt: integrationFacts.capturedAt
        })
        .from(integrationFacts)
        .where(
            and(
                eq(integrationFacts.tableName, input.table),
                eq(integrationFacts.rowId, input.rowId)
            )
        )
        .orderBy(asc(integrationFacts.id));
    return rows.map((row) => ({ ...row, op: row.op as IntegrationFact['op'] }));
}

/** Runs the production translator of `table` over each fact, in order. */
async function translate(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
}): Promise<readonly IntegrationEventDraft[]> {
    const translator = production.registry[input.table];
    if (!translator) throw new Error(`no production translator for ${input.table}`);
    const drafts: IntegrationEventDraft[] = [];
    for (const fact of await factsOf(input)) {
        drafts.push(
            ...(await translator({
                fact,
                laterFacts: [],
                read: production.buildRead({ tx: input.tx })
            }))
        );
    }
    return drafts;
}

/** Asserts every draft is a valid contract envelope (AC-17). */
function expectValid(drafts: readonly IntegrationEventDraft[]): void {
    for (const draft of drafts) {
        const parsed = IntegrationEventSchema.safeParse({
            id: '00000000-0000-4000-8000-000000000000',
            seq: 1,
            type: draft.type,
            version: INTEGRATION_EVENT_VERSION,
            occurredAt: draft.occurredAt.toISOString(),
            emittedAt: new Date().toISOString(),
            historical: false,
            naturalKey: draft.naturalKey,
            subject: draft.subject,
            data: draft.data
        });
        expect(parsed.error?.issues ?? [], draft.naturalKey).toEqual([]);
    }
}

async function insertUser(tx: DrizzleClient, prefix = 'itr'): Promise<string> {
    const id = crypto.randomUUID();
    await tx.insert(users).values({
        id,
        slug: `${prefix}-${id}`,
        email: `${prefix}-${id}@example.com`,
        displayName: 'Ana Gómez',
        firstName: 'Ana',
        emailVerified: true,
        lifecycleState: 'ACTIVE',
        contactInfo: { mobilePhone: '+5493442555123' },
        location: { city: 'Colón', region: 'Entre Ríos' }
    } as typeof users.$inferInsert);
    return id;
}

/** Inserts a plan and one version of `vertical` with one monthly option. */
async function insertPlan(tx: DrizzleClient, vertical = 'accommodation') {
    const slug = `itr-${crypto.randomUUID().slice(0, 8)}`;
    const plan = await tx.execute<{ id: string }>(
        sql`INSERT INTO plan (vertical, slug, name) VALUES (${vertical}, ${slug}, 'Plan ITR') RETURNING id`
    );
    const planId = String(plan.rows[0]?.id);
    const version = await tx.execute<{ id: string }>(
        sql`INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause)
            VALUES (${planId}, ${vertical}, 1, true, true, 30, false) RETURNING id`
    );
    const planVersionId = String(version.rows[0]?.id);
    const option = await tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${planVersionId}, 'monthly', 150000, 'ARS') RETURNING id`
    );
    return { planId, planVersionId, billingOptionId: String(option.rows[0]?.id) };
}

describe('PR 2 capture set', () => {
    it('activates exactly users, the listing tables, partners, trial and the catalog tables', () => {
        expect([...INTEGRATION_ACTIVE_CAPTURE_TABLES].sort()).toEqual(
            [
                'accommodations',
                'addon_product',
                'billing_option',
                'experiences',
                'partners',
                'plan_version',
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

describe('AC-22 account closure', () => {
    it('closure → account.closed; later owner facts carry no contact; past events are pseudonymised', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: an owner with a listing whose contact is personal, and events
            // already written for both.
            const { accommodationId, userId } = await seedAccommodation(tx, {
                publicationStatus: PublicationStatusEnum.PURGED
            });
            await tx.execute(
                sql`UPDATE users SET contact_info = '{"mobilePhone":"+5493442555123"}'::jsonb WHERE id = ${userId}`
            );
            await tx.execute(
                sql`UPDATE accommodations SET contact_info = '{"personalEmail":"owner@example.com","mobilePhone":"+5493442555123"}'::jsonb WHERE id = ${accommodationId}`
            );
            const past = [
                ...(await translate({ tx, table: 'users', rowId: userId })),
                ...(await translate({ tx, table: 'accommodations', rowId: accommodationId }))
            ];
            expect(past.map((draft) => draft.type)).toEqual([
                'user.created',
                'user.updated',
                'listing.created',
                'listing.updated'
            ]);
            await insertIntegrationEvents({ tx, drafts: past });
            await tx.delete(integrationFacts).where(eq(integrationFacts.rowId, userId));
            await tx.delete(integrationFacts).where(eq(integrationFacts.rowId, accommodationId));

            // Act: the closure write, the pseudonymisation, then a later listing edit.
            await accountClosureModel.closeAccount({ tx, userId, actorId: userId, at: new Date() });
            const rewritten = await pseudonymiseIntegrationEventsOfUser({ tx, userId });
            await tx.execute(
                sql`UPDATE accommodations SET name = 'After closure' WHERE id = ${accommodationId}`
            );

            // Assert: the closure fact is account.closed only.
            const closure = await translate({ tx, table: 'users', rowId: userId });
            expectValid(closure);
            expect(closure.map((draft) => draft.type)).toEqual(['account.closed']);
            expect(closure[0]?.data).toEqual({ userId });

            // Assert: the later listing event carries no contact field.
            const later = await translate({ tx, table: 'accommodations', rowId: accommodationId });
            expectValid(later);
            expect(later).toHaveLength(1);
            expect(later[0]?.data).toMatchObject({
                name: 'After closure',
                email: null,
                phone: null,
                whatsapp: null
            });

            // Assert: past events no longer carry any personal value.
            expect(rewritten).toEqual({ userEvents: 2, listingEvents: 2 });
            const stored = await tx
                .select({ type: integrationEvents.type, data: integrationEvents.data })
                .from(integrationEvents)
                .where(eq(integrationEvents.subjectUserId, userId));
            expect(stored).toHaveLength(4);
            const text = JSON.stringify(stored);
            expect(text).not.toContain('+5493442555123');
            expect(text).not.toContain('owner@example.com');
            expect(text).not.toContain('Seed Owner');
            for (const row of stored.filter((r) => r.type.startsWith('user.'))) {
                expect(row.data).toMatchObject({
                    email: `deleted-${userId}@pseudonym.invalid`,
                    displayName: 'deleted-user',
                    firstName: null,
                    lastName: null,
                    phones: { mobile: null, whatsapp: null, work: null, home: null },
                    city: null,
                    region: null
                });
            }
            for (const row of stored) {
                expect(
                    INTEGRATION_EVENT_DATA_SCHEMAS[row.type].safeParse(row.data).success,
                    row.type
                ).toBe(true);
            }

            // Assert: the flag is off again, so the append-only guard is back.
            const flag = await tx.execute<{ value: string | null }>(
                sql`SELECT current_setting('app.integration_pseudonymise', true) AS value`
            );
            expect(flag.rows[0]?.value).toBe('off');
        });
    });
});
