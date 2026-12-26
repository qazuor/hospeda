// HOS-3565 (A2.29): a suspended CARD agreement returns with all its children when its
// payment credits (S7, S47): toward ACTIVE and toward CANCEL_SCHEDULED.
import { eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { suspendForArrears } from '../../../src/services/billing/subscription/suspend-for-arrears.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    rejectedCycle,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

const DAY_MS = 86_400_000;
const VERTICALS = ['accommodation', 'partner', 'venue'];

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const statuses = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status)
];

/**
 * An agreement in grace whose clock already ran out and is now SUSPENDED. With
 * `cancelAuthorization: false` the rows are suspended by hand and the authorization stays
 * `active` (the «preapproval reactivated by hand» edge, H6), so S7 goes to ACTIVE; with the
 * default it suspends through S6, which cancels the authorization, so S7 goes to
 * CANCEL_SCHEDULED.
 */
async function suspendedAgreement({ cancelAuthorization = true } = {}) {
    const cycle = await rejectedCycle({
        approveOnAttempt: 2,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    await cycle.notice();
    cycle.f.clock.advance({ ms: 10 * DAY_MS });
    if (cancelAuthorization) {
        const suspended = await suspendForArrears(
            {
                subscriptionId: cycle.f.payerId,
                event: 'GRACE_EXPIRED',
                occurrenceId: `${cycle.f.payerId}:grace-expired`
            },
            { ...cycle.ports, complements: {} as never }
        );
        expect(suspended).toMatchObject({ outcome: 'SUSPENDED' });
    } else {
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(eq(subscriptions.userId, cycle.f.userId));
    }
    cycle.facts.length = 0;
    cycle.coverage.length = 0;
    return cycle;
}

describe('AC-6.2 S7 reactivates a suspended agreement', () => {
    it('toward ACTIVE: payer and children return, one RECOVERED, no CANCEL_SCHEDULED', async () => {
        // Arrange
        const s = await suspendedAgreement({ cancelAuthorization: false });
        s.approveRetry();

        // Act
        const result = await s.notice();

        // Assert
        expect(result).toMatchObject({
            outcome: 'CREDITED',
            reactivation: { outcome: 'REACTIVATED', destination: 'ACTIVE', serviceEndsAt: null }
        });
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('ACTIVE'));
        for (const row of [state.payer, ...state.children]) {
            expect(row.graceStartedAt).toBeNull();
            expect(row.graceEndsAt).toBeNull();
        }
        const recovered = s.facts.filter((fact) => fact.kind === 'RECOVERED');
        expect(recovered).toEqual([
            {
                kind: 'RECOVERED',
                userId: s.f.userId,
                subscriptionId: s.f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(VERTICALS),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: s.f.clock.now(),
                recoveredFrom: 'SUSPENDED',
                paymentId: expect.any(String)
            }
        ]);
        expect(Object.keys(recovered[0] ?? {})).not.toContain('vertical');
        expect(s.facts.filter((fact) => fact.kind === 'CANCEL_SCHEDULED')).toEqual([]);
        expect(s.coverage.map((event) => event.vertical).sort()).toEqual(VERTICALS);
        expect(s.coverage.every((event) => event.change === 'CHANGED')).toBe(true);
    });

    it('toward CANCEL_SCHEDULED: same end in the children, the paid-after-cancellation mail, RECOVERED and no CANCEL_SCHEDULED', async () => {
        // Arrange
        const s = await suspendedAgreement({ cancelAuthorization: true });
        s.approveRetry();

        // Act
        const result = await s.notice();

        // Assert
        expect(result).toMatchObject({
            outcome: 'CREDITED',
            reactivation: { outcome: 'REACTIVATED', destination: 'CANCEL_SCHEDULED' }
        });
        const state = await agreementState(s.f);
        expect(statuses(state)).toEqual(Array(4).fill('CANCEL_SCHEDULED'));
        const payerEnd = state.payer.serviceEndsAt;
        expect(payerEnd).not.toBeNull();
        for (const child of state.children)
            expect(child.serviceEndsAt?.getTime()).toBe(payerEnd?.getTime());
        for (const row of [state.payer, ...state.children]) {
            expect(row.graceStartedAt).toBeNull();
            expect(row.graceEndsAt).toBeNull();
        }
        const noticeMails = state.mails.filter(
            (mail) => mail.template === 'billing.paid-after-cancellation'
        );
        expect(noticeMails.map((mail) => mail.payload)).toEqual([
            {
                subscriptionId: s.f.payerId,
                serviceEndsAt: payerEnd?.toISOString(),
                recurringAddonsCut: false,
                locale: 'es',
                agreement: expect.objectContaining({ tradeName: 'Integration agreement' }),
                accountUnclaimed: false
            }
        ]);
        const recovered = s.facts.filter((fact) => fact.kind === 'RECOVERED');
        expect(recovered).toHaveLength(1);
        expect(recovered[0]).toMatchObject({
            subscriptionClass: 'ACUERDO',
            subscriptionId: s.f.payerId,
            agreementVerticals: expect.arrayContaining(VERTICALS),
            lineCount: 3
        });
        expect(s.facts.filter((fact) => fact.kind === 'CANCEL_SCHEDULED')).toEqual([]);
        expect(s.coverage.map((event) => event.vertical).sort()).toEqual(VERTICALS);
    });
});
