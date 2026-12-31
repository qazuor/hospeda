/** HOS-3421 (A4b.21, AC-12.29, AC-12.30, AC-12.42, AC-14.13): lowering a MANUAL price. */
import * as db from '@repo/db';
import { AGREEMENT_DEFAULTS, type AgreementVersionTerms } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { abandonAgreementVersion } from '../../../src/services/billing/agreement/abandon-agreement-version.service.js';
import { applyAgreementVersion } from '../../../src/services/billing/agreement/apply-agreement-version.service.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { readAgreementAmountAt } from '../../../src/services/billing/agreement/read-agreement-amount.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { openDueManualInstallments } from '../../../src/services/billing/subscription/open-manual-installment.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, mailsOf, staffActor } from './support/agreement-cancel-fixtures.js';
import {
    holdTransaction,
    recordingPorts,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { markReasons, termsOf, versionsOf } from './support/agreement-publish-fixtures.js';

const customers: string[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    const ids = customers.splice(0);
    if (ids.length === 0) return;
    await getServiceTestDb()
        .update(db.subscriptions)
        .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null })
        .where(db.inArray(db.subscriptions.userId, ids));
});
afterAll(closeServiceTestPool);

const OLD = 900_000;
const NEW = 600_000;
/** 00:00 of January 1 2027 in Argentina, after the fixtures' instant. */
const DUE = new Date('2027-01-01T03:00:00.000Z');

/** An `ACTIVE` MANUAL agreement of three lines and two free items, charging next on `DUE`. */
async function manual(
    input: { readonly amountMinor?: number; readonly paymentMethod?: 'CARD' | 'MANUAL' } = {}
) {
    const database = getServiceTestDb();
    const f = await database.transaction(async (tx) => {
        const seeded = await seedAgreement({
            tx,
            paymentMethod: input.paymentMethod ?? 'MANUAL',
            amountMinor: input.amountMinor ?? OLD,
            lines: threeLines
        });
        await tx
            .insert(db.agreementVersionItems)
            .values({ agreementVersionId: seeded.versionId, position: 2, text: 'A second one' });
        return seeded;
    });
    customers.push(f.userId);
    await database
        .update(db.subscriptions)
        .set({ nextChargeAt: DUE })
        .where(db.eq(db.subscriptions.id, f.payerId));
    let now = agreementFixtureNow;
    const clock = {
        now: () => now,
        set: (at: Date) => {
            now = at;
        },
        advance: () => undefined
    };
    const actor = await staffActor();
    const terms = await termsOf(f.versionId, { amountMinor: NEW });
    const { ports } = recordingPorts({ provider: f.provider, clock });
    const publish = (changes: Partial<AgreementVersionTerms> = {}) =>
        publishAgreementVersion(
            { actor, agreementId: f.agreementId, terms: { ...terms, ...changes } },
            ports
        );
    const calls = [vi.spyOn(f.provider, 'changeAmount'), vi.spyOn(f.provider, 'readAuthorization')];
    return { f, actor, terms, clock, ports, publish, calls };
}
type Manual = Awaited<ReturnType<typeof manual>>;

const payer = async (x: Manual) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.id, x.f.payerId));
    return row;
};
const statuses = async (x: Manual) => (await versionsOf(x.f.agreementId)).map((v) => v.status);
const mails = (x: Manual) =>
    mailsOf({ userId: x.f.userId, template: 'billing.agreement-price-decreased' });
const NOT_ACTIVE = { reason: 'AGREEMENT_PAYER_NOT_ACTIVE' };

async function expectNothing(x: Manual) {
    expect(await statuses(x)).toEqual(['ACTIVE']);
    expect((await payer(x))?.agreementVersionId).toBe(x.f.versionId);
    expect(await mails(x)).toEqual([]);
}

/** The installment clock at `at`, over this agreement alone. */
async function openInstallments(x: Manual, at: Date) {
    const find = db.manualPaymentModel.findDueManualSubscriptions.bind(db.manualPaymentModel);
    vi.spyOn(db.manualPaymentModel, 'findDueManualSubscriptions').mockImplementation(
        async (query) =>
            (await find({ ...query, limit: 10_000 })).filter((row) => row.userId === x.f.userId)
    );
    vi.spyOn(creditedPaymentsFromLedger, 'hasCreditedPayment').mockResolvedValue(true);
    return openDueManualInstallments(
        { pageSize: 1000 },
        { clock: { now: () => at }, billingFacts: { emit: () => undefined } }
    );
}

describe('AC-12.29 a MANUAL decrease', () => {
    it('supersedes and activates at one instant, copying lines and items, with one email', async () => {
        const x = await manual();

        const result = await x.publish();

        expect(result).toMatchObject({ httpStatus: 201, applied: true, status: 'ACTIVE' });
        const [old, next] = await versionsOf(x.f.agreementId);
        expect([old?.status, next?.status]).toEqual(['SUPERSEDED', 'ACTIVE']);
        expect(old?.closedAt).toEqual(x.clock.now());
        expect(next).toMatchObject({
            id: result.versionId,
            changeKind: 'DECREASE',
            amountMinor: NEW,
            activatedAt: x.clock.now(),
            closedAt: null
        });
        const terms = await termsOf(result.versionId);
        expect(terms).toEqual(x.terms);
        expect(terms.items).toEqual(['Integration benefit', 'A second one']);
        expect(terms.lines).toHaveLength(3);
        expect((await payer(x))?.agreementVersionId).toBe(result.versionId);
        const [mail, ...more] = await mails(x);
        expect(more).toEqual([]);
        expect(mail?.payload).toMatchObject({
            oldAmountMinor: OLD,
            newAmountMinor: NEW,
            fromChargeOn: '2027-01-01'
        });
        expect(await markReasons(x.f.payerId)).toEqual([]);
        expect(await decisionsOf({ payerId: x.f.payerId, reason: 'S53' })).toEqual([]);
        for (const call of x.calls) expect(call).not.toHaveBeenCalled();
    });

    it('makes the next installment ask for the new amount', async () => {
        const x = await manual();
        await x.publish();

        await expect(openInstallments(x, DUE)).resolves.toMatchObject({ opened: 1, errors: 0 });

        const [installment] = await getServiceTestDb()
            .select()
            .from(db.manualPayments)
            .where(db.eq(db.manualPayments.subscriptionId, x.f.payerId));
        expect(
            await readAgreementAmountAt({
                agreementId: x.f.agreementId,
                at: installment?.periodStart ?? new Date(0)
            })
        ).toMatchObject({ amountMinor: NEW });
    });

    it('has no card floor or cap', async () => {
        const x = await manual({ amountMinor: AGREEMENT_DEFAULTS.maxChargeMinor + 2 });

        await expect(
            x.publish({ amountMinor: AGREEMENT_DEFAULTS.maxChargeMinor + 1 })
        ).resolves.toMatchObject({ status: 'ACTIVE' });
        await expect(x.publish({ amountMinor: 1 })).resolves.toMatchObject({ status: 'ACTIVE' });
    });

    it('leaves nothing for apply or abandon to do', async () => {
        const x = await manual();
        const { versionId } = await x.publish();
        const input = { actor: x.actor, agreementId: x.f.agreementId, versionId };

        for (const act of [applyAgreementVersion, abandonAgreementVersion])
            await expect(act(input, x.ports)).rejects.toMatchObject({
                reason: 'AGREEMENT_VERSION_NOT_APPLYING'
            });
        for (const call of x.calls) expect(call).not.toHaveBeenCalled();
    });
});

describe('AC-12.30 an installment open or due refuses', () => {
    it('an open installment', async () => {
        const x = await manual();
        await openInstallments(x, DUE);
        expect((await payer(x))?.status).toBe('GRACE_PERIOD');

        await expect(x.publish()).rejects.toMatchObject(NOT_ACTIVE);

        await expectNothing(x);
    });

    it.each([
        ['now', 0],
        ['past', 1]
    ])('a next charge that is %s', async (_name, ms) => {
        const x = await manual();
        x.clock.set(new Date(DUE.getTime() + ms));

        await expect(x.publish()).rejects.toMatchObject(NOT_ACTIVE);

        await expectNothing(x);
    });

    it('reads the instant under the payer lock: a charge that fell due meanwhile', async () => {
        const x = await manual();
        const held = holdTransaction((tx) =>
            tx
                .select()
                .from(db.subscriptions)
                .where(db.eq(db.subscriptions.id, x.f.payerId))
                .for('update')
        );
        await held.ready;
        const publishing = x.publish().catch((error: unknown) => error);
        await waitForLockWaiters();
        x.clock.set(DUE);
        await held.release();

        expect(await publishing).toMatchObject(NOT_ACTIVE);
        await expectNothing(x);
    });

    it('waits for the installment clock and then sees the payer in grace', async () => {
        const x = await manual();
        const held = holdTransaction((tx) =>
            tx
                .update(db.subscriptions)
                .set({
                    status: 'GRACE_PERIOD',
                    graceStartedAt: DUE,
                    graceEndsAt: DUE
                })
                .where(db.eq(db.subscriptions.id, x.f.payerId))
        );
        await held.ready;
        const publishing = x.publish().catch((error: unknown) => error);
        await waitForLockWaiters();
        await held.release();

        expect(await publishing).toMatchObject(NOT_ACTIVE);
        await expectNothing(x);
    });

    it('refuses when published together with the job on the due instant', async () => {
        const x = await manual();
        x.clock.set(DUE);

        const [published, opened] = await Promise.allSettled([
            x.publish(),
            openInstallments(x, DUE)
        ]);

        expect(published).toMatchObject({ status: 'rejected', reason: NOT_ACTIVE });
        expect(opened).toMatchObject({ status: 'fulfilled', value: { opened: 1 } });
        await expectNothing(x);
    });
});

describe('AC-12.42 and AC-8.1 the refusals of a MANUAL publication', () => {
    it.each([
        ['another method', { paymentMethod: 'CARD', graceDays: 5 }, 'MANUAL'],
        ['MANUAL over a CARD agreement', { paymentMethod: 'MANUAL', graceDays: null }, 'CARD']
    ] as const)('refuses %s', async (_name, changes, held) => {
        const x = await manual({ paymentMethod: held });

        await expect(x.publish(changes)).rejects.toMatchObject({
            reason: 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'
        });

        await expectNothing(x);
    });

    it.each([
        ['a higher amount', { amountMinor: OLD + 1 }, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        ['the same amount', { amountMinor: OLD }, 'AGREEMENT_VERSION_NO_CHANGE']
    ])('refuses %s', async (_name, changes, reason) => {
        const x = await manual();

        await expect(x.publish(changes)).rejects.toMatchObject({ reason });

        await expectNothing(x);
    });

    it('carries no query parameter out of a database error, and rolls AV5 back', async () => {
        const x = await manual();
        vi.spyOn(db.agreementModel, 'insertVersion').mockRejectedValue(
            Object.assign(new Error('insert failed, params: secret-item'), {
                params: ['secret-item'],
                cause: { code: '23514' }
            })
        );

        const error = await x.publish().catch((raw: unknown) => raw);

        expect(error).toMatchObject({ code: 'INTERNAL_ERROR' });
        expect((error as Error).message).not.toContain('secret-item');
        await expectNothing(x);
    });
});
