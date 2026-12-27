/**
 * HOS-3603 (AC-6.5): along the life of an agreement, every call the provider receives is about
 * the payer. The static half is `scripts/check-agreement-children-never-call-provider.ts`.
 */

import { eq, providerLinks } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { suspendForArrears } from '../../../src/services/billing/subscription/suspend-for-arrears.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { endableAgreement, ownerActor } from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { suspendedAgreement } from './support/agreement-suspended-fixtures.js';

const METHODS = [
    'authorize',
    'charge',
    'requestOneTimePayment',
    'changeAmount',
    'pause',
    'resume',
    'cancel',
    'closeOneTimePayment',
    'refund',
    'readAuthorization',
    'searchAuthorizations',
    'readCharge',
    'listCharges',
    'readOneTimePayment',
    'searchCharges'
] as const;

/** Every call any fake provider received since the test started. */
const received: { readonly method: string; readonly input: unknown }[] = [];

beforeEach(() => {
    received.length = 0;
    for (const method of METHODS) {
        const original = FakePaymentProvider.prototype[method] as (input: unknown) => unknown;
        vi.spyOn(FakePaymentProvider.prototype, method).mockImplementation(function (
            this: FakePaymentProvider,
            input: unknown
        ) {
            received.push({ method, input });
            return original.call(this, input);
        } as never);
    }
});
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** The calls that name a child in any part of their input. */
const namingAChild = (childIds: readonly string[]) =>
    received.filter(({ input }) => childIds.some((id) => JSON.stringify(input).includes(id)));
const methodsUsed = () => new Set(received.map(({ method }) => method));

describe('AC-6.5 the provider only hears about the payer', () => {
    it('activation', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: true, lines: threeLines });
        const { ports } = recordingPorts(f);
        received.length = 0;

        const result = await activateSubscription(f.payerId, ports);

        expect(result.activated).toBe(true);
        expect(f.childIds).toHaveLength(3);
        expect(methodsUsed()).toContain('readAuthorization');
        expect(namingAChild(f.childIds)).toEqual([]);
    });

    it('a paid month, a rejected one, the suspension that cancels and the return', async () => {
        const s = await suspendedAgreement({ cancelAuthorization: true });
        s.approveRetry();
        const result = await s.notice();

        expect(result).toMatchObject({ reactivation: { outcome: 'REACTIVATED' } });
        const { children } = await agreementState(s.f);
        expect(children).toHaveLength(3);
        for (const method of ['readCharge', 'readAuthorization', 'cancel'])
            expect(methodsUsed()).toContain(method);
        expect(namingAChild(children.map((child) => child.id))).toEqual([]);
    });

    it('the cancellation its owner asks for, and the end of the service', async () => {
        const { f, ports } = await endableAgreement();
        received.length = 0;

        await cancelActiveSubscription(
            { actor: ownerActor(f.userId), subscriptionId: f.payerId },
            ports
        );

        const { payer } = await agreementState(f);
        expect(payer.status).toBe('CANCEL_SCHEDULED');
        const now = payer.serviceEndsAt;
        if (!now) throw new Error('The cancellation sets no end');
        await getServiceTestDb().transaction((tx) =>
            serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now })
        );
        const ended = await agreementState(f);
        expect(ended.children.map((child) => child.status)).toEqual(Array(3).fill('CANCELLED'));
        expect(received).toContainEqual({
            method: 'cancel',
            input: { authorizationId: f.authorizationId }
        });
        expect(namingAChild(f.childIds)).toEqual([]);
    });
});

describe('AC-6.5 an act aimed at a child never reaches the provider', () => {
    it.each(['activate', 'suspend', 'cancel', 'cancel direct'] as const)('%s', async (act) => {
        // Arrange
        const state = {
            activate: 'PENDING',
            suspend: 'GRACE',
            cancel: 'ACTIVE',
            'cancel direct': 'SUSPENDED'
        } as const;
        const { f, ports } = await endableAgreement({ state: state[act] });
        const [childId] = f.childIds;
        if (!childId) throw new Error('Fixture has no child');
        const before = await agreementState(f);
        const target = { actor: ownerActor(f.userId), subscriptionId: childId };
        const acts = {
            activate: () => activateSubscription(childId, ports),
            suspend: () =>
                suspendForArrears(
                    {
                        subscriptionId: childId,
                        event: 'GRACE_EXPIRED',
                        occurrenceId: `${childId}:grace-expired`
                    },
                    ports
                ),
            cancel: () => cancelActiveSubscription(target, ports),
            'cancel direct': () => cancelDirectSubscription(target, ports)
        };
        received.length = 0;

        // Act: some acts answer, others throw their refusal. Neither may call the provider.
        const [outcome] = await Promise.allSettled([acts[act]()]);

        // Assert
        if (act === 'activate')
            expect(outcome).toMatchObject({ value: { activated: false, subscriptionId: childId } });
        if (act === 'suspend')
            expect(outcome).toMatchObject({ value: { outcome: 'NOT_APPLICABLE' } });
        if (act === 'cancel' || act === 'cancel direct')
            expect(outcome).toMatchObject({ reason: { reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' } });
        expect(received).toEqual([]);
        expect(await agreementState(f)).toEqual(before);
    });

    it('the database refuses the link that would give a child a provider id', async () => {
        const { f } = await endableAgreement();
        const [childId] = f.childIds;
        if (!childId) throw new Error('Fixture has no child');

        const insert = getServiceTestDb().insert(providerLinks).values({
            subscriptionId: childId,
            provider: 'MERCADO_PAGO',
            providerId: crypto.randomUUID()
        });

        await expect(insert).rejects.toMatchObject({
            cause: { message: expect.stringContaining('cannot have a provider link') }
        });
        const links = await getServiceTestDb()
            .select({ id: providerLinks.subscriptionId })
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, childId));
        expect(links).toEqual([]);
    });
});
