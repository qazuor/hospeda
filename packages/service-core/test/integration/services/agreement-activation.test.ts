// HOS-3553 (A2.18): the activation of an agreement and its after-commit work.
import {
    agreementVersions,
    buildEmailDedupKey,
    buildEventOccurrence,
    eq,
    getDb,
    subscriptions
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

const threeLines = [
    { vertical: 'venue' },
    { vertical: 'accommodation' },
    { vertical: 'partner' }
] as const;

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

async function pendingAgreement(input: Parameters<typeof linkedAgreement>[0] = {}) {
    const f = await linkedAgreement({ state: 'PENDING', approved: true, ...input });
    return { f, ...recordingPorts(f) };
}

describe('activateAgreementPayer', () => {
    it('AC-5.1 activates payer, three children, version and agreement, with one mail', async () => {
        // Arrange
        const { f, ports } = await pendingAgreement({
            lines: threeLines,
            cycle: 'annual',
            amountMinor: 987_600
        });
        const nextChargeAt = new Date('2027-12-26T12:00:00Z');

        // Act
        const result = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now(), nextChargeAt },
            ports
        );

        // Assert
        expect(result.activated).toBe(true);
        const state = await agreementState(f);
        expect(state.payer.status).toBe('ACTIVE');
        expect(state.payer.nextChargeAt).toEqual(nextChargeAt);
        expect(state.children.map((child) => child.status)).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
        expect(state.version).toBe('ACTIVE');
        expect(state.agreement).toBe('ACTIVE');
        expect(state.marks).toEqual([]);
        expect(state.losses).toEqual([]);
        expect(state.mails.map(({ template, payload }) => ({ template, payload }))).toEqual([
            {
                template: 'billing.agreement-confirmed',
                payload: {
                    subscriptionId: f.payerId,
                    locale: 'es',
                    agreement: {
                        tradeName: 'Integration agreement',
                        lines: expect.arrayContaining(
                            threeLines.map(({ vertical }) => ({
                                vertical,
                                planName: 'Private plan',
                                complements: []
                            }))
                        ),
                        items: ['Integration benefit']
                    },
                    accountUnclaimed: false,
                    amountMinor: 987_600,
                    cycle: 'annual',
                    paymentMethod: 'CARD'
                }
            }
        ]);
        expect(state.mails[0]?.dedupKey).toBe(
            buildEmailDedupKey({
                recipient: f.userId,
                template: 'billing.agreement-confirmed',
                occurrence: buildEventOccurrence({ eventId: f.versionId })
            })
        );
    });

    it('AC-11.1 and AC-11.5 publishes one fact and one event per vertical, only after commit', async () => {
        // Arrange
        const { f, ports, facts, coverage } = await pendingAgreement({ lines: threeLines });
        const readAuthorization = vi.spyOn(f.provider, 'readAuthorization');
        const cancel = vi.spyOn(f.provider, 'cancel');

        // Act
        const result = await getDb().transaction((tx) =>
            activateAgreementPayer({ subscriptionId: f.payerId, now: f.clock.now(), tx }, ports)
        );

        // Assert
        expect(facts).toEqual([]);
        expect(coverage).toEqual([]);
        if (!result.activated) throw new Error('Expected an activation');
        await result.afterCommit();
        expect(facts).toEqual([
            {
                kind: 'SUBSCRIPTION_ACTIVATED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(['accommodation', 'partner', 'venue']),
                lineCount: 3,
                actorKind: 'SYSTEM',
                cycle: 'monthly',
                amountMinor: 1500,
                currency: 'ARS',
                occurredAt: f.clock.now()
            }
        ]);
        expect(Object.keys(facts[0] ?? {})).not.toContain('vertical');
        expect(Object.keys(facts[0] ?? {})).not.toContain('planVersionId');
        expect(coverage.map((event) => event.vertical).sort()).toEqual([
            'accommodation',
            'partner',
            'venue'
        ]);
        expect(readAuthorization).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
    });

    it("rolls everything back with the caller's transaction", async () => {
        // Arrange
        const { f, ports, facts } = await pendingAgreement({ lines: threeLines });

        // Act
        await expect(
            getDb().transaction(async (tx) => {
                await activateAgreementPayer(
                    { subscriptionId: f.payerId, now: f.clock.now(), tx },
                    ports
                );
                throw new Error('caller failed');
            })
        ).rejects.toThrow('caller failed');

        // Assert
        const state = await agreementState(f);
        expect([state.payer.status, ...state.children.map((child) => child.status)]).toEqual(
            Array(4).fill('PENDING_AUTHORIZATION')
        );
        expect([state.version, state.agreement]).toEqual(['OFFERED', 'OFFERED']);
        expect(state.mails).toEqual([]);
        expect(facts).toEqual([]);
    });

    it('AC-5.7 a second call writes nothing', async () => {
        // Arrange
        const { f, ports } = await pendingAgreement();
        await activateAgreementPayer({ subscriptionId: f.payerId, now: f.clock.now() }, ports);
        const before = await agreementState(f);
        const readAuthorization = vi.spyOn(f.provider, 'readAuthorization');
        const cancel = vi.spyOn(f.provider, 'cancel');
        f.clock.advance({ ms: 5_000 });

        // Act
        const second = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            ports
        );

        // Assert
        expect(second).toEqual({ activated: false, terminal: true });
        expect(await agreementState(f)).toEqual(before);
        expect(readAuthorization).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
        'ABANDONED',
        'CHARGE_DECLINED'
    ] as const)('AC-5.7 a payer already %s under an OFFERED version is a no-op', async (status) => {
        // Arrange
        const { f, ports, facts } = await pendingAgreement();
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status })
            .where(eq(subscriptions.userId, f.userId));
        const before = await agreementState(f);

        // Act
        const result = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            ports
        );

        // Assert
        expect(result).toEqual({ activated: false, terminal: true });
        expect(before.version).toBe('OFFERED');
        expect(await agreementState(f)).toEqual(before);
        expect(facts).toEqual([]);
    });

    it('AC-5.5 abandons a pending payer whose offer is closed, and leaves the cancel to the caller', async () => {
        // Arrange
        const { f, ports } = await pendingAgreement();
        await getServiceTestDb()
            .update(agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: f.clock.now() })
            .where(eq(agreementVersions.id, f.versionId));

        const cancel = vi.spyOn(f.provider, 'cancel');

        // Act
        const result = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            ports
        );

        // Assert
        expect(result).toEqual({
            activated: false,
            terminal: true,
            afterCommit: expect.any(Function)
        });
        const state = await agreementState(f);
        expect(state.payer.status).toBe('ABANDONED');
        expect(state.mails).toEqual([]);
        expect(cancel).not.toHaveBeenCalled();
        if (!result.activated) await result.afterCommit?.();
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
    });

    it('never activates through a child', async () => {
        const { f, ports } = await pendingAgreement();
        await expect(
            activateAgreementPayer(
                { subscriptionId: f.childIds[0] ?? '', now: f.clock.now() },
                ports
            )
        ).rejects.toThrow('Only an agreement payer');
        expect((await agreementState(f)).children[0]?.status).toBe('PENDING_AUTHORIZATION');
    });

    it('AC-5.7 two activations at once commit one: one mail, one fact', async () => {
        // Arrange
        const { f, ports, facts } = await pendingAgreement({ lines: threeLines });
        const input = { subscriptionId: f.payerId, now: f.clock.now() };
        let second: ReturnType<typeof activateAgreementPayer> | undefined;

        // Act: the second one starts, on its own connection, while the first holds the locks.
        const first = await getDb().transaction(async (tx) => {
            const result = await activateAgreementPayer({ ...input, tx }, ports);
            second = activateAgreementPayer(input, ports);
            await waitForLockWaiters();
            return result;
        });
        const results = [first, await second];
        for (const result of results) if (result?.activated) await result.afterCommit();

        // Assert
        expect(results[0]?.activated).toBe(true);
        expect(results[1]).toEqual({ activated: false, terminal: true });
        const state = await agreementState(f);
        expect([state.payer.status, state.version, state.agreement]).toEqual(
            Array(3).fill('ACTIVE')
        );
        expect(state.mails).toHaveLength(1);
        expect(facts).toHaveLength(1);
        expect(state.marks).toEqual([]);
    });

    it('the inherited Tourist VIP clause cancels the standalone one and never a child', async () => {
        // Arrange
        const { f, ports, facts } = await pendingAgreement({
            lines: [{ vertical: 'tourist' }, { vertical: 'venue', inheritsTouristVip: true }]
        });

        // Act
        const result = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            { ...ports, touristVipInheritance: { inherits: async () => true } }
        );
        if (!result.activated) throw new Error('Expected an activation');
        const after = await result.afterCommit();

        // Assert
        expect(after).toEqual({ touristVipCancelled: 0 });
        expect((await agreementState(f)).children.map((child) => child.status)).toEqual([
            'ACTIVE',
            'ACTIVE'
        ]);
        expect(facts).toHaveLength(1);
    });
});
