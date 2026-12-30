// HOS-3565 (A2.29): a suspended CARD agreement returns with all its children when its
// payment credits (S7, S48): toward ACTIVE and toward CANCEL_SCHEDULED.
import { eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { statusesOf, suspendedAgreement } from './support/agreement-suspended-fixtures.js';

const DAY_MS = 86_400_000;
const VERTICALS = ['accommodation', 'partner', 'venue'];

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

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
        expect(statusesOf(state)).toEqual(Array(4).fill('ACTIVE'));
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
        expect(statusesOf(state)).toEqual(Array(4).fill('CANCEL_SCHEDULED'));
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

    it('a repeated notice of the same payment emits no second RECOVERED', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: false });
        s.approveRetry();

        await s.notice();
        await s.notice();

        expect(s.facts.filter((fact) => fact.kind === 'RECOVERED')).toHaveLength(1);
        expect(statusesOf(await agreementState(s.f))).toEqual(Array(4).fill('ACTIVE'));
    });

    it('a suspended payer without an unpaid-period anchor does not return', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: false });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ graceStartedAt: null, graceEndsAt: null })
            .where(eq(subscriptions.userId, s.f.userId));
        s.approveRetry();

        const result = await s.notice();

        expect(result).toMatchObject({
            outcome: 'CREDITED',
            reactivation: { outcome: 'NOT_APPLICABLE', reason: 'NO_UNPAID_ANCHOR' }
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(Array(4).fill('SUSPENDED'));
        expect(s.facts.filter((fact) => fact.kind === 'RECOVERED')).toHaveLength(0);
    });

    it('a second suspension returns again after a later credited charge', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: false });
        s.approveRetry();
        await s.notice();
        const anchor = s.f.clock.now();
        await getServiceTestDb()
            .update(subscriptions)
            .set({
                status: 'SUSPENDED',
                graceStartedAt: anchor,
                graceEndsAt: new Date(anchor.getTime() + DAY_MS)
            })
            .where(eq(subscriptions.userId, s.f.userId));
        s.facts.length = 0;
        s.coverage.length = 0;

        const { recorded } = await creditedCharge(s.f, s.ports);

        expect(recorded).toMatchObject({
            reactivation: { outcome: 'REACTIVATED', destination: 'ACTIVE' }
        });
        expect(s.facts.filter((fact) => fact.kind === 'RECOVERED')).toHaveLength(1);
        expect(statusesOf(await agreementState(s.f))).toEqual(Array(4).fill('ACTIVE'));
    });

    it('reactivates toward CANCEL_SCHEDULED with the S11 rule wired (no complement rule for a payer)', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: true });
        s.approveRetry();
        (s.ports as { complements?: unknown }).complements = {};

        const result = await s.notice();

        expect(result).toMatchObject({
            outcome: 'CREDITED',
            reactivation: { outcome: 'REACTIVATED', destination: 'CANCEL_SCHEDULED' }
        });
        expect(statusesOf(await agreementState(s.f))).toEqual(Array(4).fill('CANCEL_SCHEDULED'));
    });
});
