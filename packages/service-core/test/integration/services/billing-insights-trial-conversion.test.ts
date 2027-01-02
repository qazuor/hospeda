import type { DrizzleClient } from '@repo/db';
import { PermissionEnum, RoleEnum, TrialStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { readTrialConversion } from '../../../src/index.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { joinChildren } from './support/agreement-insights-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import {
    hideCommittedAccounts,
    makeInternal,
    seedMoneyManualPayment,
    seedMoneyPayment
} from './support/insights-money-fixtures.js';
import { seedInsightsTrial } from './support/insights-trial-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

afterAll(closeServiceTestPool);

const NOW = new Date('2026-12-15T15:00:00.000Z');
const STARTED = new Date('2026-10-20T15:00:00.000Z');
const ENDED = new Date('2026-11-10T15:00:00.000Z');
const PAID = new Date('2026-11-05T15:00:00.000Z');
const actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

const readMonths = (tx: DrizzleClient) =>
    readTrialConversion({ actor }, { clock: { now: () => NOW }, executor: tx });

async function november(tx: DrizzleClient) {
    const { ended, converted, rate } =
        (await readMonths(tx)).find((row) => row.month === '2026-11') ?? {};
    return { ended, converted, rate };
}

async function alone(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    await withServiceTestTransaction(async (tx) => {
        await hideCommittedAccounts(tx);
        await run(tx);
    });
}

/** A customer whose trial ended, with a subscription in the given vertical. */
async function seedEnded(
    tx: DrizzleClient,
    input: {
        readonly startedAt?: Date;
        readonly endsAt?: Date;
        readonly vertical?: string;
        readonly class?: 'PRINCIPAL' | 'COMPLEMENTO';
        readonly status?: TrialStatusEnum;
    } = {}
) {
    const vertical = input.vertical ?? 'accommodation';
    const { userId } = await seedCoverageUser(tx);
    await seedInsightsTrial(tx, {
        userId,
        status: input.status ?? TrialStatusEnum.TRIAL_EXPIRED,
        clock: { startedAt: input.startedAt ?? STARTED, endsAt: input.endsAt ?? ENDED }
    });
    const { subscriptionId } = await seedCoverageSubscription(tx, {
        userId,
        vertical,
        ...(await seedCoveragePlanVersion(tx, vertical)),
        status: 'ACTIVE',
        class: input.class
    });
    return { userId, subscriptionId };
}

const pay = (tx: DrizzleClient, subscriptionId: string, at = PAID) =>
    seedMoneyPayment(tx, { subscriptionId, factAt: at, coveredAt: at });

describe('AC-F7a-6.3: how many trials led to a payment', () => {
    it('divides those who paid by those who ended that month', async () => {
        await alone(async (tx) => {
            const card = await seedEnded(tx);
            await pay(tx, card.subscriptionId);
            const manual = await seedEnded(tx);
            await seedMoneyManualPayment(tx, {
                subscriptionId: manual.subscriptionId,
                registeredBy: manual.userId,
                registeredAt: PAID,
                covers: true
            });
            // Paying after the month closed improves it: on purpose.
            const late = await seedEnded(tx);
            await pay(tx, late.subscriptionId, new Date('2026-12-14T15:00:00.000Z'));
            await seedEnded(tx);

            expect(await november(tx)).toEqual({ ended: 4, converted: 3, rate: 0.75 });
        });
    });

    it('does not count money from before, from another vertical or from an add-on', async () => {
        await alone(async (tx) => {
            const before = await seedEnded(tx);
            await pay(tx, before.subscriptionId, new Date(STARTED.getTime() - 1));
            const elsewhere = await seedEnded(tx, { vertical: 'experience' });
            await pay(tx, elsewhere.subscriptionId);
            const addon = await seedEnded(tx, { class: 'COMPLEMENTO' });
            await pay(tx, addon.subscriptionId);

            expect(await november(tx)).toEqual({ ended: 3, converted: 0, rate: 0 });
        });
    });

    it('answers six Argentine months, with no rate where none ended', async () => {
        await alone(async (tx) => {
            await seedEnded(tx, { endsAt: new Date('2026-12-01T02:59:59.999Z') });
            await seedEnded(tx, { endsAt: new Date('2026-12-01T03:00:00.000Z') });
            // It has not ended yet.
            await seedEnded(tx, {
                endsAt: new Date('2026-12-20T15:00:00.000Z'),
                status: TrialStatusEnum.TRIAL_ACTIVE
            });
            // It ended, even if the cron did not close it.
            await seedEnded(tx, {
                endsAt: new Date('2026-12-14T15:00:00.000Z'),
                status: TrialStatusEnum.TRIAL_ACTIVE
            });
            await seedEnded(tx, {
                startedAt: new Date('2026-06-10T15:00:00.000Z'),
                endsAt: new Date('2026-07-01T02:59:59.999Z')
            });

            const months = await readMonths(tx);

            expect(
                months.map((row) => [row.month, row.ended, row.converted, row.rate, row.partial])
            ).toEqual([
                ['2026-07', 0, 0, null, false],
                ['2026-08', 0, 0, null, false],
                ['2026-09', 0, 0, null, false],
                ['2026-10', 0, 0, null, false],
                ['2026-11', 1, 0, 0, false],
                ['2026-12', 2, 0, 0, true]
            ]);
        });
    });

    it('breaks each month down by vertical', async () => {
        await alone(async (tx) => {
            const paid = await seedEnded(tx);
            await pay(tx, paid.subscriptionId);
            await seedEnded(tx);
            const { userId } = await seedCoverageUser(tx);
            await seedInsightsTrial(tx, {
                userId,
                vertical: 'experience',
                status: TrialStatusEnum.TRIAL_EXPIRED,
                clock: { startedAt: STARTED, endsAt: ENDED }
            });

            const month = (await readMonths(tx)).find((row) => row.month === '2026-11');

            expect(month?.byVertical).toEqual([
                { vertical: 'accommodation', ended: 2, converted: 1, rate: 0.5 },
                { vertical: 'experience', ended: 1, converted: 0, rate: 0 }
            ]);
        });
    });
});

describe('AC-F7a-6.4: what is not a payment', () => {
    it('counts a courtesy, a loose transfer and a held charge as ended only', async () => {
        await alone(async (tx) => {
            const granted = await seedEnded(tx, { status: TrialStatusEnum.TRIAL_CONVERTED });
            await seedPermanentGrant(tx, {
                beneficiaryUserId: granted.userId,
                grantedBy: granted.userId,
                anchors: [{ vertical: 'accommodation' }]
            });
            const loose = await seedEnded(tx);
            await seedMoneyManualPayment(tx, {
                subscriptionId: loose.subscriptionId,
                registeredBy: loose.userId,
                registeredAt: PAID,
                entry: 'UNALLOCATED',
                covers: false
            });
            const held = await seedEnded(tx);
            await seedMoneyPayment(tx, { subscriptionId: held.subscriptionId, factAt: PAID });

            expect(await november(tx)).toEqual({ ended: 3, converted: 0, rate: 0 });
        });
    });
});

describe('AC-F7a-6.2 and AC-F7a-1.5: who is not counted', () => {
    it('leaves out trials with no clock and team accounts, on both sides', async () => {
        await alone(async (tx) => {
            const counted = await seedEnded(tx);
            await pay(tx, counted.subscriptionId);
            const team = await seedEnded(tx);
            await pay(tx, team.subscriptionId);
            await makeInternal(tx, team.userId);
            const { userId } = await seedCoverageUser(tx);
            await seedInsightsTrial(tx, { userId, clock: null });

            expect(await november(tx)).toEqual({ ended: 1, converted: 1, rate: 1 });
            const total = (await readMonths(tx)).reduce((sum, row) => sum + row.ended, 0);
            expect(total).toBe(1);
        });
    });
});

it('refuses without the permission', async () => {
    await alone(async (tx) => {
        await expect(
            readTrialConversion(
                { actor: { ...actor, permissions: [] } },
                { clock: { now: () => NOW }, executor: tx }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
});

/** A customer whose trial ended and who then joined an agreement, and what its payer paid. */
async function seedAgreed(
    tx: DrizzleClient,
    input: {
        readonly joinedAt?: Date;
        readonly paidAt?: Date;
        readonly vertical?: 'accommodation' | 'venue';
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly entry?: 'INSTALLMENT' | 'UNALLOCATED';
    } = {}
) {
    const agreement = await seedAgreement({
        tx,
        paymentMethod: input.paymentMethod,
        lines: [{ vertical: input.vertical ?? 'accommodation' }, { vertical: 'experience' }]
    });
    await joinChildren(tx, agreement.childIds, input.joinedAt ?? new Date('2026-11-01T15:00:00Z'));
    await seedInsightsTrial(tx, {
        userId: agreement.userId,
        status: TrialStatusEnum.TRIAL_CONVERTED,
        clock: { startedAt: STARTED, endsAt: ENDED }
    });
    const at = input.paidAt ?? PAID;
    if (input.paymentMethod === 'MANUAL')
        await seedMoneyManualPayment(tx, {
            subscriptionId: agreement.payerId,
            registeredBy: agreement.userId,
            registeredAt: at,
            entry: input.entry,
            covers: input.entry !== 'UNALLOCATED'
        });
    else await pay(tx, agreement.payerId, at);
    return agreement;
}

describe('AC-23.6: a trial converted by an agreement', () => {
    it('counts the money credited to the payer, by card or by hand', async () => {
        await alone(async (tx) => {
            await seedAgreed(tx);
            await seedAgreed(tx, { paymentMethod: 'MANUAL' });

            expect(await november(tx)).toEqual({ ended: 2, converted: 2, rate: 1 });
        });
    });

    it.each([
        ['before the child joined', { joinedAt: new Date('2026-11-06T15:00:00Z') }],
        [
            'before the trial started',
            {
                joinedAt: new Date('2026-10-01T15:00:00Z'),
                paidAt: new Date('2026-10-19T15:00:00Z')
            }
        ],
        ['for another vertical', { vertical: 'venue' }],
        ['not allocated to a period', { paymentMethod: 'MANUAL', entry: 'UNALLOCATED' }]
    ] as const)('does not count money %s', async (_label, input) => {
        await alone(async (tx) => {
            await seedAgreed(tx, input);

            expect(await november(tx)).toEqual({ ended: 1, converted: 0, rate: 0 });
        });
    });

    it('counts neither an authorization alone nor what another customer paid', async () => {
        await alone(async (tx) => {
            const other = await seedAgreement({ tx, lines: [{ vertical: 'accommodation' }] });
            await joinChildren(tx, other.childIds, new Date('2026-11-01T15:00:00Z'));
            await pay(tx, other.payerId);
            const authorized = await seedAgreement({ tx, lines: [{ vertical: 'accommodation' }] });
            await seedInsightsTrial(tx, {
                userId: authorized.userId,
                status: TrialStatusEnum.TRIAL_CONVERTED,
                clock: { startedAt: STARTED, endsAt: ENDED }
            });

            expect(await november(tx)).toEqual({ ended: 1, converted: 0, rate: 0 });
        });
    });
});
