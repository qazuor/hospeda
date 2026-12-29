/** HOS-3497 (AC-17.9, AC-17.10, AC-17.11): one features-added mail per agreement and launch. */
import { type DrizzleClient, emailOutbox, eq, users } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { enqueueAgreementAdditionsNotices } from '../../../src/services/plan-catalog/agreement-additions-notice.js';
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
    launchKey: string,
    key?: string
) {
    const lines = await originsOf(tx, agreement.childIds);
    return propagateAdditionsToPrivatePlans({
        tx,
        launchKey,
        now,
        changes: lines.map((line) => change(line.originPlanId, feature(key)))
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
                        additions: [
                            { kind: 'FEATURE', label: 'Estadísticas de cada evento', value: null }
                        ]
                    },
                    {
                        vertical: 'venue',
                        additions: [
                            { kind: 'FEATURE', label: 'Estadísticas de cada evento', value: null }
                        ]
                    }
                ]
            });
            // The raw catalog key never reaches the customer.
            expect(JSON.stringify(mails[0]?.payload)).not.toContain(NEW_FEATURE);
            const [raw] = await tx
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, agreement.userId));
            // 10:00 in Argentina of the day after the launch.
            expect(raw?.sendAfter?.toISOString()).toBe('2026-12-27T13:00:00.000Z');
        });
    });
});

/** The payload of the only features-added mail of an account. */
async function onlyPayload(tx: DrizzleClient, userId: string) {
    const mails = await featuresAddedMails(tx, userId);
    expect(mails).toHaveLength(1);
    return mails[0]?.payload as {
        readonly locale: string;
        readonly accountUnclaimed: boolean;
        readonly lines: readonly {
            readonly vertical: string;
            readonly additions: readonly { readonly label: string }[];
        }[];
    };
}

describe('the features-added notice: what it says (AC-17.9)', () => {
    it.each([
        ['en', 'Per-event statistics'],
        ['pt', 'Estatísticas de cada evento']
    ])('names the additions in the language of a %s account', async (languageWeb, label) => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });
            await tx
                .update(users)
                .set({ settings: { languageWeb } as never })
                .where(eq(users.id, agreement.userId));

            await launchAdditions(tx, agreement, `language-${languageWeb}`);

            const payload = await onlyPayload(tx, agreement.userId);
            expect(payload.locale).toBe(languageWeb);
            expect(payload.lines.map(({ additions }) => additions.map((row) => row.label))).toEqual(
                [[label]]
            );
        });
    });

    it('names one key by the label of each vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
            });

            await launchAdditions(tx, agreement, 'per-vertical', 'has_verification_badge');

            const payload = await onlyPayload(tx, agreement.userId);
            expect(
                payload.lines.map(({ vertical, additions }) => [vertical, additions[0]?.label])
            ).toEqual([
                ['experience', 'Sello de experiencia verificada'],
                ['venue', 'Sello de local verificado']
            ]);
        });
    });

    it.each([
        ['a provisioned account nobody claimed', now, null, true],
        ['a provisioned account already claimed', now, now, false],
        ['an account the customer opened', null, null, false]
    ])('marks the account as unclaimed or not: %s', async (_name, provisionedAt, claimedAt, unclaimed) => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });
            await tx
                .update(users)
                .set({ provisionedAt, claimedAt })
                .where(eq(users.id, agreement.userId));

            await launchAdditions(tx, agreement, 'claim');

            expect((await onlyPayload(tx, agreement.userId)).accountUnclaimed).toBe(unclaimed);
        });
    });

    it('stops the launch when the catalog cannot name a key, and mails nobody', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });

            await expect(
                enqueueAgreementAdditionsNotices({
                    tx,
                    launchKey: 'unnamed',
                    now,
                    gained: (await originsOf(tx, agreement.childIds)).map(({ versionId }) => ({
                        planVersionId: versionId,
                        additions: [{ kind: 'FEATURE', key: 'no_such_key', value: null }]
                    }))
                })
            ).rejects.toMatchObject({
                code: 'CONFIGURATION_ERROR',
                message: expect.stringContaining('"no_such_key"')
            });
            expect(await featuresAddedMails(tx, agreement.userId)).toEqual([]);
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

    it('a second launch that adds something else sends its own mail', async () => {
        await withServiceTestTransaction(async (tx) => {
            const agreement = await seedAgreement({ tx });

            await launchAdditions(tx, agreement, 'first');
            await launchAdditions(tx, agreement, 'second', 'venue_guest_list');

            const mails = await featuresAddedMails(tx, agreement.userId);
            expect(mails).toHaveLength(2);
            expect(JSON.stringify(mails.map((mail) => mail.payload))).toContain(
                'Lista de invitados por evento'
            );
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
