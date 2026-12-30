// HOS-3401 (A4b.11): before registering an installment of a MANUAL agreement, staff reads what
// activates and when the next one opens (MP1 preview, AC-12.17, AC-10.3).
import { coveredPeriods, manualPaymentModel, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import {
    previewManualPaymentRegistration,
    registerManualPayment
} from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    holdTransaction,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    MANUAL_DUE,
    MANUAL_VERTICALS,
    openInstallmentOf,
    retireManualAgreements,
    staffActor,
    trackManualAgreement
} from './support/agreement-manual-cycle-fixtures.js';

/** March 14, 23:00 in Argentina, and March 15, 00:30: either side of the entry rule. */
const ON_THE_14TH = new Date('2027-03-15T02:00:00.000Z');
const ON_THE_15TH = new Date('2027-03-15T03:30:00.000Z');
const APRIL_1 = new Date('2027-04-01T03:00:00.000Z');
const MAY_1 = new Date('2027-05-01T03:00:00.000Z');

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** A staff member that exists, so it can be recorded as who registered. */
async function seededStaff() {
    const actor = staffActor();
    await getServiceTestDb()
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    return actor;
}

/** An offered agreement with its first installment open. */
async function offered() {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'PENDING', lines: threeLines })
    );
    trackManualAgreement(f);
    const installment = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: new Date('2027-03-10T12:00:00.000Z'),
            tx
        })
    );
    const actor = await seededStaff();
    const input = { actor, subscriptionId: f.payerId, manualPaymentId: installment.id };
    return { f, input };
}

const at = (instant: Date) => ({ clock: { now: () => instant } });

const snapshot = async (f: Awaited<ReturnType<typeof offered>>['f']) => ({
    state: await agreementState(f),
    installments: await installmentsOfPayer(f.payerId)
});

describe('preview of the first installment of a MANUAL agreement', () => {
    it('lists what activates, the period and the next installment, writing nothing', async () => {
        const { f, input } = await offered();
        const before = await snapshot(f);

        const preview = await previewManualPaymentRegistration(input, at(ON_THE_14TH));

        expect(preview).toMatchObject({
            effect: 'S29',
            periodStart: ON_THE_14TH,
            nextChargeAt: APRIL_1,
            agreement: { periodEnd: APRIL_1 }
        });
        expect(preview.agreement?.lines.map((line) => line.vertical).sort()).toEqual([
            ...MANUAL_VERTICALS
        ]);
        for (const line of preview.agreement?.lines ?? []) expect(line.planName).not.toBe('');
        expect(await snapshot(f)).toEqual(before);
    });

    it('takes no lock: it answers while another act holds the agreement', async () => {
        const { f, input } = await offered();
        const holder = holdTransaction((tx) =>
            lockAgreementScope({ tx, agreementId: f.agreementId })
        );
        await holder.ready;
        try {
            await expect(
                previewManualPaymentRegistration(input, at(ON_THE_14TH))
            ).resolves.toMatchObject({ effect: 'S29' });
        } finally {
            await holder.release();
        }
    });

    it('refuses a period already covered with the same start, as the registration does', async () => {
        const { f, input } = await offered();
        const db = getServiceTestDb();
        const other = await manualPaymentModel.insertRegisteredUnallocated({
            subscriptionId: f.payerId,
            periodStart: ON_THE_14TH,
            registeredBy: input.actor.id,
            registeredAt: ON_THE_14TH,
            tx: db
        });
        await db.insert(coveredPeriods).values({
            subscriptionId: f.payerId,
            periodStart: ON_THE_14TH,
            manualPaymentId: other.id,
            creditedAt: ON_THE_14TH
        });
        const conflict = { code: 'ALREADY_EXISTS', reason: 'MANUAL_PAYMENT_COVERAGE_CONFLICT' };

        await expect(
            previewManualPaymentRegistration(input, at(ON_THE_14TH))
        ).rejects.toMatchObject(conflict);
        await expect(
            registerManualPayment(input, {
                ...at(ON_THE_14TH),
                agreementActivation: {
                    provider: undefined as never,
                    beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
                    touristVipInheritance: { inherits: async () => false }
                }
            })
        ).rejects.toMatchObject(conflict);
    });

    it('is computed again on confirmation: past midnight of the 15th the dates move', async () => {
        const { input } = await offered();
        const preview = await previewManualPaymentRegistration(input, at(ON_THE_14TH));

        const result = await registerManualPayment(input, {
            ...at(ON_THE_15TH),
            agreementActivation: {
                provider: undefined as never,
                beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
                touristVipInheritance: { inherits: async () => false }
            }
        });

        expect(preview.nextChargeAt).toEqual(APRIL_1);
        expect(result.nextChargeAt).toEqual(MAY_1);
    });
});

describe('preview of a later installment of a MANUAL agreement', () => {
    it('keeps the 1st as start and activates nothing', async () => {
        const f = await activeManualAgreement();
        const { manualPaymentId } = await openInstallmentOf(f);
        const input = { actor: await seededStaff(), subscriptionId: f.payerId, manualPaymentId };

        const preview = await previewManualPaymentRegistration(
            input,
            at(new Date('2027-02-09T15:00:00.000Z'))
        );

        const next = new Date('2027-03-01T03:00:00.000Z');
        expect(preview).toMatchObject({ periodStart: MANUAL_DUE, nextChargeAt: next });
        expect(preview.agreement).toEqual({ periodEnd: next, lines: [] });
    });
});

describe('who may preview a registration of an agreement', () => {
    it('refuses staff without BILLING_MANAGE_AGREEMENTS', async () => {
        const { input } = await offered();
        const actor = staffActor({ without: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] });

        await expect(
            previewManualPaymentRegistration({ ...input, actor }, at(ON_THE_14TH))
        ).rejects.toMatchObject({ reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' });
    });

    it('sends a child to its payer', async () => {
        const { f, input } = await offered();

        await expect(
            previewManualPaymentRegistration(
                { ...input, subscriptionId: f.childIds[0] ?? '' },
                at(ON_THE_14TH)
            )
        ).rejects.toMatchObject({
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: f.payerId }
        });
    });
});
