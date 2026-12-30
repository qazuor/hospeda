// HOS-3405 (A4b.9): registering the first transfer activates the whole MANUAL agreement in one
// commit (D28), re-dates the installment to the registration and schedules the next one.
import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import {
    agreements,
    agreementVersions,
    and,
    coveredPeriods,
    domainEvent,
    eq,
    manualPaymentModel,
    platformSettings,
    receipts,
    sql,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import type { SinkFact } from '../../../src/services/billing/facts/billing-fact-sink.js';
import { declareManualPaymentUnpaid } from '../../../src/services/billing/subscription/declare-manual-unpaid.service.js';
import {
    previewManualPaymentRegistration,
    registerManualPayment
} from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    holdTransaction,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { linksOf, seedLink } from './support/agreement-link-fixtures.js';
import {
    installmentsOfPayer,
    MANUAL_VERTICALS,
    retireManualAgreements,
    staffActor,
    trackManualAgreement
} from './support/agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';
import { noTouristVip } from './support/tourist-vip.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** An offered MANUAL agreement over three verticals with its first installment open. */
async function offered(offeredAt = new Date('2027-03-01T15:00:00.000Z')) {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            amountMinor: 9_000,
            lines: threeLines,
            state: 'PENDING'
        })
    );
    trackManualAgreement(f);
    const installment = await db.transaction((tx) =>
        manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: offeredAt,
            tx
        })
    );
    const coverage: CoverageChangedEvent[] = [];
    const facts: SinkFact[] = [];
    const actor = staffActor();
    // The registration is signed by a real account.
    await db
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    const input = { actor, subscriptionId: f.payerId, manualPaymentId: installment.id };
    const ports = (at: Date) => ({
        clock: { now: () => at },
        beforeCancelNotice: outboxBeforeCancelNotice(),
        coverageNotices: {
            emitCoverageChanged: async (event: CoverageChangedEvent) => void coverage.push(event)
        },
        billingFacts: { emit: (fact: SinkFact) => void facts.push(fact) },
        agreementActivation: {
            provider: f.provider,
            beforeCancelNotice: outboxBeforeCancelNotice(),
            touristVipInheritance: noTouristVip
        }
    });
    const register = (at: Date) => registerManualPayment(input, ports(at));
    return { f, installment, offeredAt, coverage, facts, input, ports, register };
}

type Offered = Awaited<ReturnType<typeof offered>>;

/** Everything a refused registration must leave as it was. */
async function snapshot(s: Offered) {
    const db = getServiceTestDb();
    return {
        state: await agreementState(s.f),
        installments: await installmentsOfPayer(s.f.payerId),
        covered: await db
            .select()
            .from(coveredPeriods)
            .where(eq(coveredPeriods.subscriptionId, s.f.payerId))
    };
}

async function expectRefused(s: Offered, act: () => Promise<unknown>, refusal: object) {
    const before = await snapshot(s);
    await expect(act()).rejects.toMatchObject(refusal);
    expect(await snapshot(s)).toEqual(before);
    expect(s.coverage).toEqual([]);
    expect(s.facts).toEqual([]);
}

describe('registering the first installment of a MANUAL agreement (MP1)', () => {
    it('activates payer, children, version and agreement in one commit', async () => {
        const s = await offered();
        await seedLink({ versionId: s.f.versionId, customerUserId: s.f.userId });
        const at = new Date('2027-03-06T18:30:00.000Z');
        const next = new Date('2027-04-01T03:00:00.000Z');

        const result = await s.register(at);

        expect(result).toMatchObject({ effect: 'S29', nextChargeAt: next });
        const state = await agreementState(s.f);
        expect([state.payer.status, ...state.children.map((child) => child.status)]).toEqual(
            Array(4).fill('ACTIVE')
        );
        expect([state.version, state.agreement]).toEqual(['ACTIVE', 'ACTIVE']);
        expect(state.payer.nextChargeAt).toEqual(next);
        expect(state.losses).toEqual([]);
        const [installment] = await installmentsOfPayer(s.f.payerId);
        expect(installment).toMatchObject({ status: 'REGISTERED', periodStart: at });
        const db = getServiceTestDb();
        const covered = await db
            .select()
            .from(coveredPeriods)
            .where(eq(coveredPeriods.subscriptionId, s.f.payerId));
        expect(covered.map((row) => [row.periodStart, row.manualPaymentId])).toEqual([
            [at, s.installment.id]
        ]);
        const [receipt] = await db.select().from(receipts).where(eq(receipts.id, result.receiptId));
        expect(receipt?.dataSnapshot).toMatchObject({
            period: { start: at.toISOString(), end: next.toISOString() },
            amounts: { totalMinor: 9_000 }
        });
        const events = await db
            .select()
            .from(domainEvent)
            .where(
                and(
                    eq(domainEvent.eventType, 'manual_payment.reimputed'),
                    eq(domainEvent.entityId, s.installment.id)
                )
            );
        expect(events.map((event) => event.changes)).toEqual([
            [
                {
                    field: 'manual_payment.period_start',
                    old: s.offeredAt.toISOString(),
                    new: at.toISOString()
                }
            ]
        ]);
        expect((await linksOf(s.f.versionId)).map((link) => link.revokeReason)).toEqual([
            'VERSION_CLOSED'
        ]);
        const templates = state.mails.map((mail) => mail.template);
        expect(templates.filter((name) => name === 'billing.agreement-confirmed')).toHaveLength(1);
        expect(templates).not.toContain('billing.signup-confirmed');
        expect(s.coverage.map((event) => event.vertical).sort()).toEqual([...MANUAL_VERTICALS]);
        expect(s.facts).toEqual([
            expect.objectContaining({
                kind: 'SUBSCRIPTION_ACTIVATED',
                subscriptionClass: 'ACUERDO',
                subscriptionId: s.f.payerId,
                occurredAt: at
            })
        ]);
    });

    it.each([
        ['on March 1', '2027-03-01T15:00:00.000Z', '2027-04-01'],
        ['on March 6, five days later', '2027-03-06T15:00:00.000Z', '2027-04-01'],
        ['on March 14 at 23:59', '2027-03-15T02:59:00.000Z', '2027-04-01'],
        ['on March 15 at 00:00', '2027-03-15T03:00:00.000Z', '2027-05-01'],
        ['on March 20', '2027-03-20T15:00:00.000Z', '2027-05-01'],
        ['on March 31', '2027-03-31T15:00:00.000Z', '2027-05-01']
    ])('registered %s, charges next on %s', async (_name, at, day) => {
        const s = await offered();

        const result = await s.register(new Date(at));

        expect(result.nextChargeAt).toEqual(new Date(`${day}T03:00:00.000Z`));
    });

    it('follows the registration day, not the offer day', async () => {
        const s = await offered(new Date('2027-03-14T15:00:00.000Z'));

        const result = await s.register(new Date('2027-03-15T15:00:00.000Z'));

        expect(result.nextChargeAt).toEqual(new Date('2027-05-01T03:00:00.000Z'));
    });

    it('succeeds while paid signups are frozen (D36)', async () => {
        const s = await offered();
        const db = getServiceTestDb();
        await db.insert(platformSettings).values({
            key: 'billing.paidSignupsFreeze',
            value: { frozen: true },
            updatedBy: s.f.userId
        });

        try {
            await expect(s.register(s.offeredAt)).resolves.toMatchObject({ effect: 'S29' });
        } finally {
            await db
                .delete(platformSettings)
                .where(eq(platformSettings.key, 'billing.paidSignupsFreeze'));
        }
    });

    it('waits for the agreement before it locks the payer', async () => {
        const s = await offered();
        const held = holdTransaction((tx) =>
            lockAgreementScope({ tx, agreementId: s.f.agreementId })
        );
        await held.ready;
        const act = s.register(s.offeredAt);
        try {
            await waitForLockWaiters();
            await getServiceTestDb().execute(
                sql`SELECT id FROM subscription WHERE id = ${s.f.payerId} FOR UPDATE NOWAIT`
            );
        } finally {
            await held.release();
            await act;
        }
        expect((await agreementState(s.f)).agreement).toBe('ACTIVE');
    });

    it('nothing else activates an unpaid offer', async () => {
        const s = await offered();

        await expectRefused(s, () => declareManualPaymentUnpaid(s.input, s.ports(s.offeredAt)), {
            reason: 'MANUAL_PAYMENT_NOT_IN_GRACE'
        });
        expect((await agreementState(s.f)).agreement).toBe('OFFERED');
    });
});

describe('a refused first registration writes nothing', () => {
    it.each(['version', 'agreement'] as const)('when the %s is no longer offered', async (what) => {
        const s = await offered();
        const db = getServiceTestDb();
        if (what === 'version')
            await db
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: s.offeredAt })
                .where(eq(agreementVersions.id, s.f.versionId));
        else
            await db
                .update(agreements)
                .set({ status: 'WITHDRAWN', endedAt: s.offeredAt, endReason: 'WITHDRAWN' })
                .where(eq(agreements.id, s.f.agreementId));

        await expectRefused(s, () => s.register(s.offeredAt), {
            code: 'ALREADY_EXISTS',
            reason: what === 'version' ? 'AGREEMENT_VERSION_NOT_OFFERED' : 'AGREEMENT_NOT_LIVE'
        });
    });

    it('when the actor targets a child of their own account, with 403 first', async () => {
        const s = await offered();
        const input = {
            ...s.input,
            actor: { ...s.input.actor, id: s.f.userId },
            subscriptionId: s.f.childIds[0] ?? ''
        };
        const refusal = { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };

        await expectRefused(s, () => registerManualPayment(input, s.ports(s.offeredAt)), refusal);
        await expectRefused(s, () => previewManualPaymentRegistration(input), refusal);
    });

    it('when the target is a child', async () => {
        const s = await offered();
        const input = { ...s.input, subscriptionId: s.f.childIds[0] ?? '' };
        const refusal = {
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: s.f.payerId }
        };

        await expectRefused(s, () => registerManualPayment(input, s.ports(s.offeredAt)), refusal);
        await expectRefused(s, () => previewManualPaymentRegistration(input), refusal);
    });

    it.each(['permission', 'customer'] as const)('without the %s gate', async (who) => {
        const s = await offered();
        const actor =
            who === 'permission'
                ? staffActor({ without: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] })
                : { ...staffActor(), id: s.f.userId };

        await expectRefused(
            s,
            () => registerManualPayment({ ...s.input, actor }, s.ports(s.offeredAt)),
            { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' }
        );
    });

    it('when the activation ports are not wired', async () => {
        const s = await offered();
        const { agreementActivation: _none, ...bare } = s.ports(s.offeredAt);

        await expectRefused(s, () => registerManualPayment(s.input, bare), {
            reason: 'AGREEMENT_ACTIVATION_NOT_WIRED'
        });
    });

    // The preview of an agreement is A4b.11's: until then it answers no dates.
    it('on the preview, which is not built for agreements yet', async () => {
        const s = await offered();

        await expectRefused(s, () => previewManualPaymentRegistration(s.input), {
            reason: 'MANUAL_PAYMENT_NOT_MANUAL'
        });
    });
});
