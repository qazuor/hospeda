/**
 * The customer notice of a public launch that enlarged their private plan (D45, US-17). One mail
 * per agreement and launch, enqueued inside the launch's own transaction.
 */
import {
    agreements,
    agreementVersionLines,
    agreementVersions,
    and,
    asc,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    eq,
    inArray,
    partnerApplicationModel,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { startOfMarketDay } from '@repo/utils';
import { ServiceError } from '../../types';
import { resolveAdditionLabel } from './agreement-addition-labels.js';
import type { PrivatePlanAddition } from './private-plan-additions.js';

/** Template key of the customer notice. */
export const AGREEMENT_FEATURES_ADDED_TEMPLATE = 'billing.agreement-features-added';

/** Payer states whose customer hears about an addition: the agreement is in force. */
const NOTIFIED_PAYER_STATUSES = ['ACTIVE', 'GRACE_PERIOD', 'CANCEL_SCHEDULED'] as const;

/** Local time of the notice's earliest send: 10:00 Argentina. */
const SEND_AFTER_LOCAL_HOUR = 10;

/** One version that gained something, with what it gained. */
export interface GainedVersion {
    readonly planVersionId: string;
    readonly additions: readonly PrivatePlanAddition[];
}

/** One agreement and the gained lines of its payer's version. */
interface Recipient {
    readonly agreementId: string;
    readonly tradeName: string;
    readonly customerUserId: string;
    readonly email: string;
    readonly provisionedAt: Date | null;
    readonly claimedAt: Date | null;
    lines: { readonly vertical: string; readonly additions: readonly PrivatePlanAddition[] }[];
}

/**
 * Enqueues one `billing.agreement-features-added` mail per agreement that uses a gained plan
 * version, listing what was added per vertical in the account's language. A key the catalog
 * cannot name stops the launch (the transaction rolls back).
 *
 * @param input.tx - The launch's transaction
 * @param input.launchKey - What names the launch (the dedup event id)
 * @param input.now - The launch's instant; the mail is scheduled for 10:00 Argentina next day
 * @param input.gained - Every version that gained something, with its additions
 */
export async function enqueueAgreementAdditionsNotices(input: {
    readonly tx: DrizzleClient;
    readonly launchKey: string;
    readonly now: Date;
    readonly gained: readonly GainedVersion[];
}): Promise<void> {
    const additionsByVersion = new Map(
        input.gained.map((version) => [version.planVersionId, version.additions])
    );
    const versionIds = [...additionsByVersion.keys()];
    if (versionIds.length === 0) return;

    const rows = await input.tx
        .select({
            agreementId: agreements.id,
            tradeName: agreements.tradeName,
            customerUserId: agreements.customerUserId,
            email: users.email,
            provisionedAt: users.provisionedAt,
            claimedAt: users.claimedAt,
            vertical: agreementVersionLines.vertical,
            planVersionId: agreementVersionLines.planVersionId
        })
        .from(agreementVersionLines)
        .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
        .innerJoin(
            agreementVersions,
            eq(agreementVersions.id, agreementVersionLines.agreementVersionId)
        )
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .innerJoin(
            subscriptions,
            and(
                eq(subscriptions.agreementVersionId, agreementVersions.id),
                eq(subscriptions.class, 'ACUERDO')
            )
        )
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .where(
            and(
                inArray(agreementVersionLines.planVersionId, versionIds),
                inArray(subscriptions.status, [...NOTIFIED_PAYER_STATUSES])
            )
        )
        .orderBy(asc(agreements.id), asc(agreementVersionLines.vertical));

    const byAgreement = new Map<string, Recipient>();
    for (const row of rows) {
        if (!row.email) continue;
        const existing = byAgreement.get(row.agreementId);
        if (existing) {
            existing.lines = [
                ...existing.lines,
                {
                    vertical: row.vertical,
                    additions: additionsByVersion.get(row.planVersionId) ?? []
                }
            ];
        } else {
            byAgreement.set(row.agreementId, {
                agreementId: row.agreementId,
                tradeName: row.tradeName,
                customerUserId: row.customerUserId,
                email: row.email,
                provisionedAt: row.provisionedAt,
                claimedAt: row.claimedAt,
                lines: [
                    {
                        vertical: row.vertical,
                        additions: additionsByVersion.get(row.planVersionId) ?? []
                    }
                ]
            });
        }
    }

    const sendAfter = new Date(
        startOfMarketDay({ instant: input.now, offsetDays: 1 }).getTime() +
            SEND_AFTER_LOCAL_HOUR * 60 * 60 * 1000
    );

    for (const recipient of byAgreement.values()) {
        const locale = await partnerApplicationModel.readAccountLocaleByUserId({
            tx: input.tx,
            userId: recipient.customerUserId
        });
        const lines = await Promise.all(
            recipient.lines.map(async (line) => ({
                vertical: line.vertical,
                additions: await Promise.all(
                    line.additions.map(async (addition) => {
                        const label = await resolveAdditionLabel({
                            kind: addition.kind,
                            key: addition.key,
                            vertical: line.vertical,
                            locale
                        });
                        if (label === null)
                            throw new ServiceError(
                                ServiceErrorCode.CONFIGURATION_ERROR,
                                `The catalog cannot name the ${addition.kind.toLowerCase()} key "${
                                    addition.key
                                }" of vertical "${line.vertical}"`
                            );
                        return { kind: addition.kind, label, value: addition.value };
                    })
                )
            }))
        );
        await emailOutboxModel.enqueue(
            {
                recipientUserId: recipient.customerUserId,
                recipientEmail: recipient.email,
                template: AGREEMENT_FEATURES_ADDED_TEMPLATE,
                payload: {
                    locale,
                    tradeName: recipient.tradeName,
                    accountUnclaimed:
                        recipient.provisionedAt !== null && recipient.claimedAt === null,
                    lines
                },
                sendAfter,
                dedupKey: buildEmailDedupKey({
                    recipient: recipient.customerUserId,
                    template: AGREEMENT_FEATURES_ADDED_TEMPLATE,
                    occurrence: buildEventOccurrence({
                        eventId: `agreement-additions:${input.launchKey}:${recipient.agreementId}`
                    })
                })
            },
            input.tx
        );
    }
}
