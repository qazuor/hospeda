// HOS-3562 (A2.27): an unpaid CARD agreement is suspended with all its verticals (S6, S47).
import {
    billingOptions,
    domainEventModel,
    eq,
    getDb,
    plans,
    planVersions,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    handleCancelledOnExpiredGrace,
    handleProviderPauseIsArrears
} from '../../../src/services/billing/notice/provider-pause-arrears.js';
import { isCardPayer } from '../../../src/services/billing/reconciliation/sweep/grace-expiry-check.js';
import { readAgreementSuspensionNoticeContent } from '../../../src/services/billing/subscription/arrears-suspension-notice.js';
import { reactivateFromGrace } from '../../../src/services/billing/subscription/exit-grace.service.js';
import { suspendForArrears } from '../../../src/services/billing/subscription/suspend-for-arrears.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    linkedAgreement,
    rejectedCycle,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    seedCoverageAddon,
    seedCoverageAddonInstance,
    seedCoverageAddonProduct,
    seedCoverageSubscription
} from './support/coverage-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

const DAY_MS = 86_400_000;
const VERTICALS = ['accommodation', 'partner', 'venue'];

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

/** An agreement in grace whose clock already ran out, with the S6 call the sweep makes. */
async function expiredGrace(input: Parameters<typeof rejectedCycle>[0] = {}) {
    const cycle = await rejectedCycle({
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true }),
        ...input
    });
    await cycle.notice();
    cycle.f.clock.advance({ ms: 10 * DAY_MS });
    cycle.facts.length = 0;
    const occurrenceId = `${cycle.f.payerId}:grace-expired`;
    const complements = {} as never;
    return {
        ...cycle,
        occurrenceId,
        cancel: vi.spyOn(cycle.f.provider, 'cancel'),
        suspend: () =>
            suspendForArrears(
                { subscriptionId: cycle.f.payerId, event: 'GRACE_EXPIRED', occurrenceId },
                { ...cycle.ports, complements }
            )
    };
}

const statuses = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status)
];
const suspensionMails = (state: Awaited<ReturnType<typeof agreementState>>) =>
    state.mails.filter((mail) => mail.template === 'billing.arrears-suspension');
const suspendedFacts = (facts: readonly { readonly kind: string }[]) =>
    facts.filter((fact) => fact.kind === 'SUSPENDED_FOR_ARREARS');

describe('AC-6.2 S6 on a CARD agreement whose grace ended', () => {
    it('suspends payer and children with one loss, one event per vertical, one mail, one fact', async () => {
        // Arrange
        const s = await expiredGrace();

        // Act
        const result = await s.suspend();

        // Assert: S32 is not even tried, an agreement has no complements.
        expect(result).toEqual({
            outcome: 'SUSPENDED',
            subscriptionId: s.f.payerId,
            cancelCall: 'SENT'
        });
        const now = s.f.clock.now();
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('SUSPENDED'));
        expect([state.version, state.agreement]).toEqual(['ACTIVE', 'ACTIVE']);
        expect(s.cancel).toHaveBeenCalledExactlyOnceWith({
            authorizationId: s.f.authorizationId
        });
        expect(
            state.losses
                .map(({ vertical, lostAt }) => ({ vertical, lostAt }))
                .sort((a, b) => a.vertical.localeCompare(b.vertical))
        ).toEqual(VERTICALS.map((vertical) => ({ vertical, lostAt: now })));
        expect(s.coverage.map((event) => event.vertical).sort()).toEqual(VERTICALS);
        expect(s.coverage.every((event) => event.userId === s.f.userId)).toBe(true);
        // AC-16.3 and AC-16.5: one mail for the whole agreement.
        expect(suspensionMails(state).map((mail) => mail.payload)).toEqual([
            {
                subscriptionId: s.f.payerId,
                paymentMethod: 'CARD',
                locale: 'es',
                accountUnclaimed: false,
                agreement: {
                    tradeName: 'Integration agreement',
                    lines: expect.arrayContaining(
                        VERTICALS.map((vertical) => ({
                            vertical,
                            planName: 'Private plan',
                            touristVipLost: false,
                            oneTimeAddons: []
                        }))
                    )
                }
            }
        ]);
        // AC-11.1: one fact, of the payer, without a vertical.
        expect(s.facts).toEqual([
            {
                kind: 'SUSPENDED_FOR_ARREARS',
                userId: s.f.userId,
                subscriptionId: s.f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(VERTICALS),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: now,
                trigger: 'GRACE_EXPIRED',
                occurrenceId: s.occurrenceId,
                daysInGrace: 10
            }
        ]);
        expect(Object.keys(s.facts[0] ?? {})).not.toContain('vertical');
    });

    it('a repeated S6 changes nothing', async () => {
        const s = await expiredGrace();
        await s.suspend();
        const before = await agreementState(s.f);
        s.f.clock.advance({ ms: DAY_MS });
        expect(await s.suspend()).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_IN_GRACE' });
        expect(await agreementState(s.f)).toEqual(before);
        expect(s.facts).toHaveLength(1);
        expect(s.coverage).toHaveLength(3);
    });

    it.each([
        ['the notice has not left yet', { deliver: false, broken: false }, 'NOTICE_NOT_SENT'],
        ['the provider cancel fails', { deliver: true, broken: true }, 'CANCEL_FAILED']
    ] as const)('writes nothing when %s', async (_name, { deliver, broken }, reason) => {
        const s = await expiredGrace({
            beforeCancelNotice: outboxBeforeCancelNotice({ deliver })
        });
        if (broken) s.cancel.mockRejectedValue(new Error('provider unavailable'));
        expect(await s.suspend()).toMatchObject({ outcome: 'DEFERRED', reason });
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('GRACE_PERIOD'));
        expect(state.losses).toEqual([]);
        expect(s.facts).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('a child that cannot be processed rolls the whole suspension back', async () => {
        const s = await expiredGrace();
        await getServiceTestDb().transaction((tx) =>
            driftChild({ tx, childId: s.f.childIds[0] ?? '', status: 'CANCELLED' })
        );
        const insert = vi
            .spyOn(domainEventModel, 'insert')
            .mockRejectedValueOnce(new Error('event insert failed'));
        await expect(s.suspend()).rejects.toThrow('event insert failed');
        insert.mockRestore();
        const state = await agreementState(s.f);
        expect(statuses(state).sort()).toEqual([
            'CANCELLED',
            'GRACE_PERIOD',
            'GRACE_PERIOD',
            'GRACE_PERIOD'
        ]);
        expect(state.losses).toEqual([]);
        expect(s.facts).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('a drifted child is marked and the others are suspended', async () => {
        const s = await expiredGrace();
        const drifted = s.f.childIds[0] ?? '';
        await getServiceTestDb().transaction((tx) =>
            driftChild({ tx, childId: drifted, status: 'CANCELLED' })
        );
        await s.suspend();
        const state = await agreementState(s.f);
        expect(state.payer.status).toBe('SUSPENDED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'CANCELLED' : 'SUSPENDED');
        expect(state.losses).toHaveLength(2);
        expect(s.coverage).toHaveLength(2);
        expect(state.marks.map((mark) => [mark.reason, mark.subscriptionId])).toEqual([
            ['HIJA_DE_ACUERDO_DESALINEADA', drifted]
        ]);
    });
});

describe('AC-6.2 a provider pause of an agreement is arrears', () => {
    it('suspends an ACTIVE agreement from the provider notice, once', async () => {
        // Arrange
        const s = await rejectedCycle({
            beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
        });
        await s.f.provider.pause({ authorizationId: s.f.authorizationId });
        const input = { subscriptionId: s.f.payerId, readAt: s.f.clock.now() };

        // Act
        await handleProviderPauseIsArrears(input, s.ports);
        await handleProviderPauseIsArrears(input, s.ports);

        // Assert
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('SUSPENDED'));
        expect(state.losses).toHaveLength(3);
        expect(state.marks).toEqual([]);
        expect(suspensionMails(state)).toHaveLength(1);
        expect(suspendedFacts(s.facts)).toEqual([
            expect.objectContaining({
                trigger: 'PROVIDER_PAUSE_OBSERVED',
                subscriptionClass: 'ACUERDO',
                lineCount: 3
            })
        ]);
    });

    it('a cancelled preapproval on an expired grace suspends too', async () => {
        const s = await expiredGrace();
        await s.f.provider.cancel({ authorizationId: s.f.authorizationId });
        s.cancel.mockClear();
        expect(
            await handleCancelledOnExpiredGrace(
                { subscriptionId: s.f.payerId, readAt: s.f.clock.now() },
                s.ports
            )
        ).toBe(true);
        expect(statuses(await agreementState(s.f))).toEqual(Array(4).fill('SUSPENDED'));
        expect(s.cancel).not.toHaveBeenCalled();
    });

    it('a notice that names a child opens a mark and touches nothing', async () => {
        const s = await rejectedCycle();
        const childId = s.f.childIds[0] ?? '';
        await handleProviderPauseIsArrears(
            { subscriptionId: childId, readAt: s.f.clock.now() },
            s.ports
        );
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('ACTIVE'));
        const [mark] = await getServiceTestDb()
            .select()
            .from(reconciliationMarks)
            .where(eq(reconciliationMarks.subscriptionId, childId));
        expect(mark?.reason).toBe('TRANSICION_NO_DECLARADA');
    });

    it.each([
        ['PRINCIPAL', 'CARD', true],
        ['ACUERDO', 'CARD', true],
        ['ACUERDO', 'MANUAL', false],
        ['PRINCIPAL', 'MANUAL', false],
        ['PRINCIPAL', 'AGREEMENT', false],
        ['COMPLEMENTO', 'CARD', false],
        ['LAPIDA', 'CARD', false]
    ] as const)('isCardPayer(%s, %s) is %s', (subscriptionClass, paymentMethod, expected) => {
        expect(isCardPayer({ class: subscriptionClass, paymentMethod })).toBe(expected);
    });
});

describe('suspension against a credited payment, on two connections', () => {
    it('the credit wins: the suspension writes nothing', async () => {
        // Arrange
        const s = await expiredGrace();
        let suspending: ReturnType<typeof s.suspend> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            await reactivateFromGrace({
                subscriptionId: s.f.payerId,
                now: s.f.clock.now(),
                tx
            });
            suspending = s.suspend();
            await waitForLockWaiters();
        });

        // Assert
        expect(await suspending).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'LOST_RACE' });
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('ACTIVE'));
        expect(state.losses).toEqual([]);
        expect(suspendedFacts(s.facts)).toEqual([]);
        expect(s.coverage).toEqual([]);
    });

    it('two suspensions at once: one act', async () => {
        const s = await expiredGrace();
        const results = await Promise.all([s.suspend(), s.suspend()]);
        expect(results.filter((result) => result.outcome === 'SUSPENDED')).toHaveLength(1);
        const state = await agreementState(s.f);
        expect(state.losses).toHaveLength(3);
        expect(suspensionMails(state)).toHaveLength(1);
        expect(suspendedFacts(s.facts)).toHaveLength(1);
        expect(s.coverage).toHaveLength(3);
    });
});

describe('readAgreementSuspensionNoticeContent', () => {
    async function contentOf(f: { readonly payerId: string }, now: Date) {
        const [payer] = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, f.payerId));
        if (!payer) throw new Error('Payer missing');
        const content = await readAgreementSuspensionNoticeContent({ subscription: payer, now });
        return new Map(content?.agreement.lines.map((line) => [line.vertical, line]));
    }

    it('each line answers for its own Tourist VIP, unless a title outside still gives it', async () => {
        // Arrange
        const f = await linkedAgreement({
            lines: [
                { vertical: 'venue', inheritsTouristVip: true },
                { vertical: 'accommodation', inheritsTouristVip: true },
                { vertical: 'partner' }
            ]
        });
        const lost = async () =>
            [...(await contentOf(f, f.clock.now()))]
                .filter(([, line]) => line.touristVipLost)
                .map(([vertical]) => vertical)
                .sort();

        // Act and assert: the two lines never excuse each other.
        expect(await lost()).toEqual(['accommodation', 'venue']);
        await getServiceTestDb().transaction(async (tx) => {
            const [plan] = await tx
                .insert(plans)
                .values({ vertical: 'experience', slug: crypto.randomUUID(), name: 'Outside' })
                .returning({ id: plans.id });
            const [version] = await tx
                .insert(planVersions)
                .values({
                    planId: plan?.id ?? '',
                    vertical: 'experience',
                    rank: nextPlanVersionRank(),
                    sellable: false,
                    current: true,
                    trialDays: 0,
                    allowsPause: false,
                    inheritsTouristVip: true
                })
                .returning({ id: planVersions.id });
            const planVersionId = version?.id ?? '';
            const [option] = await tx
                .insert(billingOptions)
                .values({ planVersionId, cycle: 'monthly', amount: 250_000, currency: 'ARS' })
                .returning({ id: billingOptions.id });
            await seedCoverageSubscription(tx, {
                userId: f.userId,
                vertical: 'experience',
                planVersionId,
                billingOptionId: option?.id ?? '',
                status: 'ACTIVE'
            });
        });
        expect(await lost()).toEqual([]);
    });

    it('lists the one-time add-ons of each vertical, never the USER ones', async () => {
        // Arrange
        const f = await linkedAgreement({
            lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
        });
        const now = f.clock.now();
        await getServiceTestDb().transaction(async (tx) => {
            for (const scopeType of ['LISTING', 'USER'] as const) {
                const addon = await seedCoverageAddon(tx, {
                    versions: [{ validity: 'FIXED_DAYS', scopeType }]
                });
                const versionId = addon.versionIds[0] ?? '';
                const { productId } = await seedCoverageAddonProduct(tx, {
                    addonId: addon.addonId,
                    versionId,
                    compatibleVerticals: ['venue']
                });
                await seedCoverageAddonInstance(tx, {
                    productId,
                    addonVersionId: versionId,
                    ownerId: f.userId,
                    targetId: scopeType === 'LISTING' ? crypto.randomUUID() : null,
                    endsAt: new Date(now.getTime() + 2.5 * DAY_MS)
                });
            }
        });

        // Act
        const lines = await contentOf(f, now);

        // Assert
        expect(lines.get('venue')?.oneTimeAddons).toEqual([
            { name: 'Coverage addon', remainingDays: 3 }
        ]);
        expect(lines.get('partner')?.oneTimeAddons).toEqual([]);
    });
});
