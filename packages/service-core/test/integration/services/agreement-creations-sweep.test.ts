/**
 * HOS-3361 (AC-5.10, AC-3.13) — the creations sweep admits the agreement payer (`ACUERDO`):
 * it links a loose preapproval by reference, re-creates it from the version's terms, refuses
 * a rejected creation, and builds the agreement result return URL in the account locale. A
 * closed offer is never re-created: its payer is abandoned with its children (S42).
 */

import {
    agreements,
    agreementVersions,
    creationSweepModel,
    eq,
    idempotencyKeys,
    providerLinks,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import {
    CREATION_RECREATE_AFTER_MS,
    runCreationsSweep
} from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    createReconciliationFake,
    resetSeededReconciliationInventory,
    trackPendingCreation,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures.js';

afterAll(closeServiceTestPool);
beforeEach(resetSeededReconciliationInventory);

const SITE_URL = 'https://example.test';

/** Seeds a committed `PENDING` agreement payer and a `PREAPPROVAL_CREATE` key for it. */
async function seedAgreementPayer(options: {
    readonly keyResult?: unknown;
    readonly keyCreatedAt?: Date;
}): Promise<{ readonly payerId: string; readonly userId: string; readonly versionId: string }> {
    const agreement = await getServiceTestDb().transaction(async (tx) =>
        seedAgreement({ tx, state: 'PENDING' })
    );
    await getServiceTestDb()
        .insert(idempotencyKeys)
        .values({
            key: crypto.randomUUID(),
            operation: 'PREAPPROVAL_CREATE',
            subjectId: agreement.payerId,
            result: options.keyResult ?? null,
            completedAt:
                options.keyResult === undefined ? null : new Date('2026-12-26T12:00:00.000Z'),
            createdAt: options.keyCreatedAt ?? new Date('2026-12-26T12:00:00.000Z')
        });
    trackPendingCreation(agreement.payerId);
    return { payerId: agreement.payerId, userId: agreement.userId, versionId: agreement.versionId };
}

describe('agreement creations sweep (HOS-3361)', () => {
    it('admits the agreement payer in the pending page, with no plan name or slug', async () => {
        const { payerId } = await seedAgreementPayer({});

        // Other files leave pending rows in this worker's database: look for this test's own.
        const page = await creationSweepModel.listPendingCreationPage({
            now: new Date('2026-12-26T13:00:00.000Z'),
            limit: 10_000
        });
        const row = page.find(({ subscription }) => subscription.id === payerId);
        expect(row?.subscription.id).toBe(payerId);
        expect(row?.subscription.class).toBe('ACUERDO');
        expect(row?.planName).toBeNull();
        expect(row?.planSlug).toBeNull();
        expect(row?.payerEmail).toBeTruthy();
    });

    it('links a loose preapproval found by reference = payer id', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T13:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        const { payerId, userId } = await seedAgreementPayer({});
        const created = await fake.authorize({
            reference: payerId,
            amount: { amountMinor: 1500, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'agreement test',
            returnUrl: 'https://example.test/return',
            payerEmail: `${userId}@example.test`
        });

        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(summary.linked).toBe(1);
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payerId));
        expect(link?.providerId).toBe(created.authorizationId);
    });

    it('re-creates from the version terms and points the return URL at the account locale', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T12:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        const { payerId } = await seedAgreementPayer({});
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const authorize = vi.spyOn(fake, 'authorize');

        const first = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );
        expect(first.recreated).toBe(0);

        await getServiceTestDb()
            .update(idempotencyKeys)
            .set({ createdAt: new Date('2026-12-26T11:00:00.000Z') })
            .where(eq(idempotencyKeys.subjectId, payerId));
        time.advance({ ms: CREATION_RECREATE_AFTER_MS + 1 });

        const recreated = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(recreated.recreated).toBe(1);
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({
                reference: payerId,
                amount: { amountMinor: 1500, currency: 'ARS' },
                cadence: { everyMonths: 1 },
                returnUrl: `${SITE_URL}/es/acuerdo/resultado/`
            })
        );
    });

    it('does not re-create after a rejected creation', async () => {
        const time = createAdjustableClock({ start: new Date('2026-12-26T13:00:00.000Z') });
        const { fake } = createReconciliationFake(time);
        await seedAgreementPayer({
            keyResult: { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' },
            keyCreatedAt: new Date('2026-12-26T11:00:00.000Z')
        });
        vi.spyOn(fake, 'searchAuthorizations').mockResolvedValue({ authorizations: [] });
        const authorize = vi.spyOn(fake, 'authorize');

        time.advance({ ms: CREATION_RECREATE_AFTER_MS + 1 });
        const summary = await withSeededPendingCreations(() =>
            runCreationsSweep(
                {},
                { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
            )
        );

        expect(summary.skippedRejected).toBe(1);
        expect(summary.recreated).toBe(0);
        expect(authorize).not.toHaveBeenCalled();
    });
});

const OLD = new Date('2026-12-26T11:00:00.000Z');

/** A payer whose creation was lost long enough ago for the sweep to re-create it. */
async function setupLostCreation(
    options: { readonly cycle?: 'annual'; readonly amountMinor?: number } = {}
) {
    const time = createAdjustableClock({ start: new Date('2026-12-26T13:00:00.000Z') });
    const { fake } = createReconciliationFake(time);
    const create = fake.authorize.bind(fake);
    const agreement = await getServiceTestDb().transaction((tx) =>
        seedAgreement({
            tx,
            state: 'PENDING',
            cycle: options.cycle ?? 'monthly',
            amountMinor: options.amountMinor ?? 7777,
            lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
        })
    );
    await getServiceTestDb().insert(idempotencyKeys).values({
        key: crypto.randomUUID(),
        operation: 'PREAPPROVAL_CREATE',
        subjectId: agreement.payerId,
        createdAt: OLD
    });
    trackPendingCreation(agreement.payerId);
    const sweep = () =>
        runCreationsSweep(
            {},
            { provider: fake, clock: time, returnUrl: SITE_URL, random: () => 0 }
        );
    return { ...agreement, time, fake, create, sweep, authorize: vi.spyOn(fake, 'authorize') };
}

type LostCreation = Awaited<ReturnType<typeof setupLostCreation>>;

const statusOf = async (id: string) =>
    (
        await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, id))
    )[0]?.status;

const keysOf = (payerId: string) =>
    getServiceTestDb().select().from(idempotencyKeys).where(eq(idempotencyKeys.subjectId, payerId));

const livePreapprovals = async (setup: LostCreation) =>
    (
        await setup.fake.searchAuthorizations({ payerEmail: `${setup.userId}@example.test` })
    ).authorizations.filter(
        ({ reference, status }) => reference === setup.payerId && status !== 'cancelled'
    ).length;

const closeVersion = (versionId: string) => ({
    table: agreementVersions,
    set: { status: 'WITHDRAWN', closedAt: OLD } as const,
    where: eq(agreementVersions.id, versionId)
});

/** Closes the version only, leaving its agreement `OFFERED`. */
async function withdrawVersion(versionId: string) {
    const { table, set, where } = closeVersion(versionId);
    await getServiceTestDb().update(table).set(set).where(where);
}

/** Closes the agreement only, leaving its version `OFFERED`. */
async function withdrawAgreement(agreementId: string) {
    await getServiceTestDb()
        .update(agreements)
        .set({ status: 'WITHDRAWN', endedAt: OLD, endReason: 'WITHDRAWN' })
        .where(eq(agreements.id, agreementId));
}

/** Nothing was created, no key was minted and the payer closed with its children (S42). */
async function expectAbandoned(setup: LostCreation) {
    expect(setup.authorize).not.toHaveBeenCalled();
    expect(await keysOf(setup.payerId)).toHaveLength(1);
    for (const id of [setup.payerId, ...setup.childIds])
        expect(await statusOf(id)).toBe('ABANDONED');
}

describe('a closed offer is never re-created (HOS-3361, S42)', () => {
    it.each([
        ['the version', (setup: LostCreation) => withdrawVersion(setup.versionId)],
        ['the agreement', (setup: LostCreation) => withdrawAgreement(setup.agreementId)]
    ])('abandons the payer and its children when %s alone stopped being OFFERED', async (_label, close) => {
        const setup = await setupLostCreation();
        await close(setup);

        const summary = await withSeededPendingCreations(setup.sweep);

        expect(summary).toMatchObject({ abandonedClosedOffer: 1, recreated: 0, rowsFailed: 0 });
        await expectAbandoned(setup);
    });

    it('abandons it when the offer is withdrawn between the page read and the creation', async () => {
        const setup = await setupLostCreation();
        const search = setup.fake.searchAuthorizations.bind(setup.fake);
        vi.spyOn(setup.fake, 'searchAuthorizations').mockImplementationOnce(async (input) => {
            await withdrawVersion(setup.versionId);
            return search(input);
        });

        const summary = await withSeededPendingCreations(setup.sweep);

        expect(summary).toMatchObject({ abandonedClosedOffer: 1, recreated: 0 });
        await expectAbandoned(setup);
    });

    it.each([
        'agreement',
        'version'
    ] as const)('waits for a withdraw that already holds the %s lock, then abandons', async (held) => {
        const setup = await setupLostCreation();
        let running: ReturnType<LostCreation['sweep']> | undefined;

        await withSeededPendingCreations(async () => {
            await getServiceTestDb().transaction(async (tx) => {
                if (held === 'agreement')
                    await tx
                        .select()
                        .from(agreements)
                        .where(eq(agreements.id, setup.agreementId))
                        .for('update');
                else
                    await tx
                        .select()
                        .from(agreementVersions)
                        .where(eq(agreementVersions.id, setup.versionId))
                        .for('update');
                running = setup.sweep();
                await new Promise((resolve) => setTimeout(resolve, 400));
                const { table, set, where } = closeVersion(setup.versionId);
                await tx.update(table).set(set).where(where);
            });
            await running;
        });

        expect(await running).toMatchObject({ abandonedClosedOffer: 1, recreated: 0 });
        await expectAbandoned(setup);
    });

    it.each([
        'a newer key',
        'a provider link',
        'a settled payer'
    ] as const)('leaves a closed offer alone when the search was overtaken by %s', async (change) => {
        const setup = await setupLostCreation();
        await withdrawVersion(setup.versionId);
        const search = setup.fake.searchAuthorizations.bind(setup.fake);
        vi.spyOn(setup.fake, 'searchAuthorizations').mockImplementationOnce(async (input) => {
            const db = getServiceTestDb();
            if (change === 'a newer key')
                await db.insert(idempotencyKeys).values({
                    key: crypto.randomUUID(),
                    operation: 'PREAPPROVAL_CREATE',
                    subjectId: setup.payerId,
                    createdAt: new Date('2026-12-26T13:00:00.000Z')
                });
            if (change === 'a provider link')
                await db.insert(providerLinks).values({
                    subscriptionId: setup.payerId,
                    provider: 'MERCADO_PAGO',
                    providerId: crypto.randomUUID()
                });
            if (change === 'a settled payer')
                await db
                    .update(subscriptions)
                    .set({ status: 'CHARGE_DECLINED' })
                    .where(eq(subscriptions.id, setup.payerId));
            return search(input);
        });

        const summary = await withSeededPendingCreations(setup.sweep);

        expect(summary).toMatchObject({ skippedRaced: 1, abandonedClosedOffer: 0 });
        expect(await statusOf(setup.payerId)).toBe(
            change === 'a settled payer' ? 'CHARGE_DECLINED' : 'PENDING_AUTHORIZATION'
        );
        expect(await statusOf(setup.childIds[0] ?? '')).toBe('PENDING_AUTHORIZATION');
    });
});

describe('re-creating an agreement checkout never doubles it (HOS-3361)', () => {
    it('sends the amount, cycle, reason, email and locale of this agreement, and no first charge date', async () => {
        const setup = await setupLostCreation({ cycle: 'annual', amountMinor: 987_600 });
        await getServiceTestDb()
            .update(users)
            .set({ settings: { languageWeb: 'en' } as never })
            .where(eq(users.id, setup.userId));
        await getServiceTestDb()
            .update(subscriptions)
            .set({ declaredPayerEmail: 'payer@mail.test', firstChargeAt: OLD })
            .where(eq(subscriptions.id, setup.payerId));

        await withSeededPendingCreations(setup.sweep);

        expect(setup.authorize.mock.calls).toEqual([
            [
                {
                    reference: setup.payerId,
                    amount: { amountMinor: 987_600, currency: 'ARS' },
                    cadence: { everyMonths: 12 },
                    reason: 'Hospeda · Integration agreement',
                    returnUrl: `${SITE_URL}/en/acuerdo/resultado/`,
                    payerEmail: 'payer@mail.test'
                }
            ]
        ]);
    });

    it('two sweeps at once, and a third later, leave one live preapproval', async () => {
        const setup = await setupLostCreation();

        const both = await withSeededPendingCreations(() =>
            Promise.all([setup.sweep(), setup.sweep()])
        );
        await withSeededPendingCreations(setup.sweep);

        expect(both.map(({ recreated }) => recreated).sort()).toEqual([0, 1]);
        expect(setup.authorize).toHaveBeenCalledTimes(1);
        expect(await livePreapprovals(setup)).toBe(1);
    });

    it('links the creation whose answer was lost instead of creating another', async () => {
        const setup = await setupLostCreation();
        setup.authorize.mockImplementationOnce(async (input) => {
            await setup.create(input);
            throw new Error('socket hang up');
        });

        expect((await withSeededPendingCreations(setup.sweep)).rowsFailed).toBe(1);
        setup.time.advance({ ms: 2 * 3_600_000 });
        const second = await withSeededPendingCreations(setup.sweep);

        expect(second).toMatchObject({ linked: 1, recreated: 0 });
        expect(setup.authorize).toHaveBeenCalledTimes(1);
        expect(await livePreapprovals(setup)).toBe(1);
    });
});
