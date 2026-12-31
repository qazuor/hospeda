import { creationSweepModel, eq, payments, providerLinks, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service.js';
import { closeProviderCancelledAttempts } from '../../../src/services/billing/reconciliation/creations/provider-cancelled-attempts-pass.js';
import { closeProviderCancelledAttempt } from '../../../src/services/billing/subscription/close-provider-cancelled-attempt.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';

afterAll(closeServiceTestPool);
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});

describe('S41 closes provider-cancelled agreement attempts', () => {
    it('the sweep and direct check share one payer notice before the window expires', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const list = creationSweepModel.listPendingCreationPage.bind(creationSweepModel);
        vi.spyOn(creationSweepModel, 'listPendingCreationPage').mockImplementation(async (query) =>
            (await list({ ...query, limit: 10_000 })).filter(
                ({ subscription }) => subscription.userId === f.userId
            )
        );
        const sweep = await closeProviderCancelledAttempts({}, f);
        expect(sweep).toMatchObject({ rowsRead: 1, closed: 1, failures: [] });
        await closeProviderCancelledAttempt({ subscriptionId: f.payerId, userId: f.userId }, f);
        const state = await agreementState(f);
        expect(state.mails).toHaveLength(1);
        expect(state.mails[0]).toMatchObject({
            template: 'billing.attempt-not-completed',
            payload: { attempt: 'AGREEMENT', subscriptionId: f.payerId, locale: 'es' }
        });
    });
    it('two simultaneous checks of the same payer queue one notice', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        await Promise.all([
            closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f),
            closeProviderCancelledAttempt({ subscriptionId: f.payerId, userId: f.userId }, f)
        ]);
        const state = await agreementState(f);
        expect(state.payer?.status).toBe('CHARGE_DECLINED');
        expect(state.mails).toHaveLength(1);
    });
    it.each([
        null,
        new Date('2026-01-01T12:00:00.000Z')
    ])('records the cancellation read without replacing an earlier stamp (%s)', async (previous) => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await getServiceTestDb()
            .update(providerLinks)
            .set({ cancelledSeenAt: previous })
            .where(eq(providerLinks.subscriptionId, f.payerId));
        await f.provider.cancel({ authorizationId: f.authorizationId });
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'CLOSED'
        });
        const [link] = await getServiceTestDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, f.payerId));
        expect(link?.cancelledSeenAt).toEqual(previous ?? f.clock.now());
    });
    it('closes the family with one agreement notice and no charge or coverage loss', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const read = vi.spyOn(f.provider, 'readAuthorization');
        const emit = vi.fn();

        const result = await closeProviderCancelledAttempt(
            { subscriptionId: f.payerId, userId: f.userId },
            { ...f, billingFacts: { emit } }
        );

        expect(result).toEqual({ outcome: 'CLOSED' });
        expect(read).toHaveBeenCalledOnce();
        const state = await agreementState(f);
        expect(state.payer.status).toBe('CHARGE_DECLINED');
        expect(state.children).toHaveLength(3);
        expect(state.children.every((child) => child.status === 'CHARGE_DECLINED')).toBe(true);
        expect(state.agreement).toBe('OFFERED');
        expect(state.version).toBe('OFFERED');
        expect(state.mails).toHaveLength(1);
        expect(state.mails[0]).toMatchObject({ template: 'billing.attempt-not-completed' });
        expect(state.losses).toEqual([]);
        expect(emit).not.toHaveBeenCalled();
        expect(
            await getServiceTestDb()
                .select()
                .from(payments)
                .where(eq(payments.subscriptionId, f.payerId))
        ).toEqual([]);
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'ALREADY_DECLINED'
        });

        // Restrict the real query's results to this fixture, never assume a clean worker.
        const list = creationSweepModel.listPendingCreationPage.bind(creationSweepModel);
        vi.spyOn(creationSweepModel, 'listPendingCreationPage').mockImplementation(async (query) =>
            (await list({ ...query, limit: 10_000 })).filter(
                ({ subscription }) => subscription.userId === f.userId
            )
        );
        expect(await closeProviderCancelledAttempts({}, f)).toMatchObject({
            rowsRead: 0,
            closed: 0,
            failures: []
        });
        expect(read).toHaveBeenCalledOnce();
        expect(await agreementState(f)).toEqual(state);
    });

    it('leaves pending and authorized provider reads unchanged', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        const before = await agreementState(f);
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'STILL_PENDING'
        });
        await f.provider.approve({ authorizationId: f.authorizationId });
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'AUTHORIZED_AT_PROVIDER'
        });
        expect(await agreementState(f)).toEqual(before);
    });

    it('allows a new payer through normal authorization after S41', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f);
        const retried = await authorizeAgreement(
            {
                agreementId: f.agreementId,
                versionId: f.versionId,
                via: { kind: 'SESSION', actorUserId: f.userId },
                payerEmail: 'payer@example.test'
            },
            {
                ...f,
                siteUrl: 'https://example.test',
                beforeCancelNotice: { beforeCancel: async () => 'SENT' }
            }
        );
        expect(retried.payerSubscriptionId).not.toBe(f.payerId);
        const rows = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        expect(rows.filter((row) => row.status === 'CHARGE_DECLINED')).toHaveLength(4);
        expect(rows.filter((row) => row.status === 'PENDING_AUTHORIZATION')).toHaveLength(4);
    });

    it('rechecks the provider link after the external read', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const before = await agreementState(f);
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            await getServiceTestDb()
                .update(providerLinks)
                .set({ providerId: crypto.randomUUID() })
                .where(eq(providerLinks.subscriptionId, f.payerId));
            return result;
        });
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'LOST_RACE'
        });
        expect(await agreementState(f)).toEqual(before);
    });

    it('loses to activation committed after its provider read without mixing family states', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const result = await read(input);
            await activateAgreementPayer(
                { subscriptionId: f.payerId, now: f.clock.now() },
                recordingPorts(f).ports
            );
            return result;
        });
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'LOST_RACE'
        });
        const state = await agreementState(f);
        expect(state.payer.status).toBe('ACTIVE');
        expect(state.children.every((child) => child.status === 'ACTIVE')).toBe(true);
        expect(state.agreement).toBe('ACTIVE');
    });

    it.each([
        'FAILED',
        'SUCCEEDED',
        'PENDING'
    ])('refuses any %s payment fact recorded during the provider read', async (status) => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const before = await agreementState(f);
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const result = await read(input);
            await getServiceTestDb()
                .insert(payments)
                .values({
                    subscriptionId: f.payerId,
                    provider: 'MERCADO_PAGO',
                    providerFactId: crypto.randomUUID(),
                    status,
                    amount: 1500,
                    currency: 'ARS',
                    factAt: f.clock.now()
                } as typeof payments.$inferInsert);
            return result;
        });
        expect(await closeProviderCancelledAttempt({ subscriptionId: f.payerId }, f)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'HAS_PAYMENT_FACT'
        });
        expect(await agreementState(f)).toEqual(before);
    });

    it('never selects a child as an independent candidate or writes it through the direct check', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        const before = await agreementState(f);
        const rowsBefore = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        const page = await creationSweepModel.listPendingCreationPage({
            now: f.clock.now(),
            limit: 10_000
        });
        expect(
            page
                .filter(({ subscription }) => subscription.userId === f.userId)
                .map(({ subscription }) => subscription.id)
        ).toEqual([f.payerId]);
        const read = vi.spyOn(f.provider, 'readAuthorization');
        for (const childId of f.childIds) {
            expect(
                await closeProviderCancelledAttempt(
                    { subscriptionId: childId, userId: f.userId },
                    f
                )
            ).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_A_LINKED_CARD_ATTEMPT' });
            await expect(
                closeProviderCancelledAttempt(
                    { subscriptionId: childId, userId: crypto.randomUUID() },
                    f
                )
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        }
        expect(read).not.toHaveBeenCalled();
        expect(await agreementState(f)).toEqual(before);
        expect(
            await getServiceTestDb()
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.userId, f.userId))
        ).toEqual(rowsBefore);
    });
});
