/** HOS-3497 (AC-17.9, AC-17.10, AC-17.11): one features-added mail per agreement and launch. */
import { type DrizzleClient, emailOutbox, eq } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { propagateAdditionsToPrivatePlans } from '../../../src/services/plan-catalog/propagate-additions-to-private-plans.js';
import { type AgreementFixtureState, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { readMailsTo } from './support/agreement-notice-outbox.js';
import { change, feature, NEW_FEATURE, now } from './support/private-plan-launch-fixtures.js';

afterAll(closeServiceTestPool);

async function originsOf(tx: DrizzleClient, childIds: readonly string[]) {
    const { planVersions, plans, subscriptions, inArray, eq: dbEq } = await import('@repo/db');
    const rows = await tx
        .select({ planId: plans.id, originPlanId: plans.originPlanId, versionId: planVersions.id })
        .from(subscriptions)
        .innerJoin(planVersions, dbEq(planVersions.id, subscriptions.planVersionId))
        .innerJoin(plans, dbEq(plans.id, planVersions.planId))
        .where(inArray(subscriptions.id, [...childIds]));
    return rows.map((row) => ({ ...row, originPlanId: row.originPlanId as string }));
}

async function launchAdditions(
    tx: DrizzleClient,
    agreement: Awaited<ReturnType<typeof seedAgreement>>,
    launchKey: string
) {
    const lines = await originsOf(tx, agreement.childIds);
    return propagateAdditionsToPrivatePlans({
        tx,
        launchKey,
        now,
        changes: lines.map((line) => change(line.originPlanId, feature()))
    });
}

async function featuresAddedMails(tx: DrizzleClient, userId: string) {
    const mails = await readMailsTo(tx, userId);
    return mails.filter((mail) => mail.template === 'billing.agreement-features-added');
}

describe('the features-added notice of a public launch (AC-17.9)', () => {
    it('sends one mail listing what was added per vertical, in the account language', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
            });

            await launchAdditions(tx, agreement, 'one-mail');

            const mails = await featuresAddedMails(tx, agreement.userId);
            expect(mails).toHaveLength(1);
            expect(mails[0]).toMatchObject({
                template: 'billing.agreement-features-added',
                recipientEmail: `${agreement.userId}@example.test`
            });
            expect(mails[0]?.payload).toMatchObject({
                locale: 'es',
                tradeName: 'Integration agreement',
                accountUnclaimed: false,
                lines: [
                    {
                        vertical: 'experience',
                        additions: [{ kind: 'FEATURE', label: expect.any(String), value: null }]
                    },
                    {
                        vertical: 'venue',
                        additions: [{ kind: 'FEATURE', label: expect.any(String), value: null }]
                    }
                ]
            });
            // The raw catalog key never reaches the customer.
            expect(JSON.stringify(mails[0]?.payload)).not.toContain(NEW_FEATURE);
            const [raw] = await tx
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, agreement.userId));
            expect(raw?.sendAfter).toBeInstanceOf(Date);
        });
    });
});

describe('the features-added notice: who gets it (AC-17.10)', () => {
    it.each<[AgreementFixtureState, boolean]>([
        ['ACTIVE', true],
        ['GRACE', true],
        ['CANCEL_SCHEDULED', true],
        ['PENDING', false],
        ['SUSPENDED', false],
        ['CANCELLED', false]
    ])('an agreement whose payer is %s is mailed: %s', async (state, mailed) => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx, state });

            await launchAdditions(tx, agreement, `state-${state}`);

            expect(await featuresAddedMails(tx, agreement.userId)).toHaveLength(mailed ? 1 : 0);
        });
    });
});

describe('the features-added notice: idempotency (AC-17.11)', () => {
    it('a launch that already ran enqueues no second mail', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });

            await launchAdditions(tx, agreement, 'twice');
            await launchAdditions(tx, agreement, 'twice');

            expect(await featuresAddedMails(tx, agreement.userId)).toHaveLength(1);
        });
    });

    it('a launch that changes nothing sends nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });
            const lines = await originsOf(tx, agreement.childIds);

            await propagateAdditionsToPrivatePlans({
                tx,
                launchKey: 'no-op',
                now,
                changes: lines.map((line) =>
                    change(line.originPlanId, { entitlements: [], limits: [] })
                )
            });

            expect(await featuresAddedMails(tx, agreement.userId)).toHaveLength(0);
        });
    });
});
