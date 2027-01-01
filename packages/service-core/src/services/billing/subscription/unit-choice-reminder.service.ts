/**
 * The reminder to choose which units stay before a queued plan change (HOS-55). One place decides
 * whether there is still something to choose: the hourly job asks it before queueing the mail, and
 * the sender asks it again before the mail goes out.
 */
import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    buildEmailDedupKey,
    buildEventOccurrence,
    emailOutbox,
    emailOutboxModel,
    eq,
    getDb,
    gt,
    isNull,
    listingNoticesModel,
    lte,
    plans,
    planVersions,
    sql,
    subscriptionScheduledChanges,
    subscriptions,
    users
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { LimitKeyEnum, type UnitNoun, VerticalEnum } from '@repo/schemas';
import { resolvePlanDisplayName } from '../plan-display-name.js';
import type { DowngradeSurplusPorts } from './downgrade-surplus-preview.js';
import { readQueuedUnitSurplus } from './downgrade-unit-choices.js';

const logger = createLogger('unit-choice-reminder');

/** Outbox template of the reminder. */
export const UNIT_DOWNGRADE_REMINDER_TEMPLATE = 'billing.unit-downgrade-reminder';

/** How long before the change the owner is reminded. */
export const UNIT_CHOICE_REMINDER_HOURS = 72;

const HOUR_MS = 3_600_000;

/** A queued change whose owner still has units to choose. */
export interface PendingUnitChoice {
    readonly planName: string;
    readonly effectiveAt: Date;
    /** One entry per cap of units with a surplus and no choice. */
    readonly choices: readonly {
        readonly targetLimit: number;
        readonly publishedCount: number;
        /** The words the owner uses for the units under this cap, without repeats. */
        readonly nouns: readonly UnitNoun[];
    }[];
}

/** What one run of {@link sendUnitChoiceReminders} did. */
export interface UnitChoiceReminderSummary {
    /** Mails queued; in a dry run, the ones that would be. */
    readonly reminded: number;
    readonly nothingToChoose: number;
    readonly failed: number;
}

/** The queued changes an owner can still choose for, as the save of a choice requires. */
const choosable = (now: Date) =>
    and(
        eq(subscriptions.class, 'PRINCIPAL'),
        eq(subscriptions.vertical, VerticalEnum.ACCOMMODATION),
        eq(subscriptions.status, 'ACTIVE'),
        eq(subscriptions.paymentMethod, 'CARD'),
        isNull(subscriptionScheduledChanges.planMigrationSubscriptionId),
        gt(subscriptionScheduledChanges.effectiveAt, now)
    );

/**
 * Reads what the owner still has to choose on a queued change. A limit key stored on the change is a
 * choice already made, even with an empty list: the owner confirmed without marking any.
 *
 * @param input.ownerId - Only a change of this owner is read
 * @returns The plan, the date and the caps without a choice, or `null` when none is left: the change
 *   was applied, cancelled or replaced, its date arrived, or nothing is over
 */
export async function readPendingUnitChoice(
    input: { readonly scheduledChangeId: string; readonly ownerId: string; readonly now: Date },
    ports: DowngradeSurplusPorts
): Promise<PendingUnitChoice | null> {
    const [queued] = await getDb()
        .select({
            subscriptionId: subscriptions.id,
            effectiveAt: subscriptionScheduledChanges.effectiveAt,
            keepSelection: subscriptionScheduledChanges.keepSelection,
            slug: plans.slug,
            name: plans.name
        })
        .from(subscriptionScheduledChanges)
        .innerJoin(subscriptions, eq(subscriptions.id, subscriptionScheduledChanges.subscriptionId))
        .innerJoin(
            planVersions,
            eq(planVersions.id, subscriptionScheduledChanges.targetPlanVersionId)
        )
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                eq(subscriptionScheduledChanges.id, input.scheduledChangeId),
                eq(subscriptions.userId, input.ownerId),
                choosable(input.now)
            )
        )
        .limit(1);
    if (!queued) return null;
    const found = await readQueuedUnitSurplus(
        { userId: input.ownerId, subscriptionId: queued.subscriptionId },
        ports
    );
    const undecided = (found?.surpluses ?? []).filter(
        ({ limitKey }) => queued.keepSelection?.[limitKey] === undefined
    );
    if (undecided.length === 0) return null;
    const listings = await listingNoticesModel.readOwnerListingNotices({
        vertical: VerticalEnum.ACCOMMODATION,
        ownerId: input.ownerId
    });
    return {
        effectiveAt: queued.effectiveAt,
        planName: await resolvePlanDisplayName({
            vertical: VerticalEnum.ACCOMMODATION,
            plan: { slug: queued.slug, name: queued.name }
        }),
        choices: undecided.map(({ limitKey, targetLimit, publishedCount }) => {
            const family = limitKey === LimitKeyEnum.MAX_COMPLEX_UNITS ? 'COMPLEX' : 'HOTEL';
            const nouns = listings.flatMap((listing) =>
                listing.family === family && listing.unitNoun ? [listing.unitNoun] : []
            );
            return { targetLimit, publishedCount, nouns: [...new Set(nouns)] };
        })
    };
}

/**
 * Queues one reminder per queued change that applies within {@link UNIT_CHOICE_REMINDER_HOURS} and
 * has units left to choose. The dedup key is the id of the queued row, so the hourly job sends one
 * per request. An owner that fails is logged and the rest go on.
 *
 * @param input.dryRun - Counts without queueing anything
 */
export async function sendUnitChoiceReminders(
    input: { readonly dryRun: boolean },
    ports: DowngradeSurplusPorts & { readonly clock: Clock }
): Promise<UnitChoiceReminderSummary> {
    const now = ports.clock.now();
    const until = new Date(now.getTime() + UNIT_CHOICE_REMINDER_HOURS * HOUR_MS);
    const rows = await getDb()
        .select({
            id: subscriptionScheduledChanges.id,
            subscriptionId: subscriptions.id,
            ownerId: users.id,
            email: users.email
        })
        .from(subscriptionScheduledChanges)
        .innerJoin(subscriptions, eq(subscriptions.id, subscriptionScheduledChanges.subscriptionId))
        .innerJoin(users, eq(users.id, subscriptions.userId))
        .where(
            and(
                choosable(now),
                lte(subscriptionScheduledChanges.effectiveAt, until),
                isNull(users.deletedAt),
                sql`NOT EXISTS (
                    SELECT 1 FROM ${emailOutbox}
                    WHERE ${emailOutbox.template} = ${UNIT_DOWNGRADE_REMINDER_TEMPLATE}
                      AND ${emailOutbox.recipientUserId} = ${users.id}
                      AND ${emailOutbox.payload} ->> 'scheduledChangeId' = ${subscriptionScheduledChanges.id}::text
                )`
            )
        )
        .orderBy(
            asc(subscriptionScheduledChanges.effectiveAt),
            asc(subscriptionScheduledChanges.id)
        );
    const summary = { reminded: 0, nothingToChoose: 0, failed: 0 };
    for (const { id, subscriptionId, ownerId, email } of rows) {
        try {
            const pending = await readPendingUnitChoice(
                { scheduledChangeId: id, ownerId, now },
                ports
            );
            if (!pending || !email) {
                summary.nothingToChoose++;
                continue;
            }
            if (!input.dryRun)
                await emailOutboxModel.enqueue({
                    recipientUserId: ownerId,
                    recipientEmail: email,
                    template: UNIT_DOWNGRADE_REMINDER_TEMPLATE,
                    payload: { scheduledChangeId: id },
                    dedupKey: buildEmailDedupKey({
                        recipient: ownerId,
                        template: UNIT_DOWNGRADE_REMINDER_TEMPLATE,
                        occurrence: buildEventOccurrence({ eventId: id })
                    })
                });
            summary.reminded++;
        } catch (error) {
            summary.failed++;
            // A failed query carries its parameters in the message, and here those are an address.
            const cause = error instanceof Error ? (error.cause ?? error) : error;
            logger.error(
                { subscriptionId, reason: cause instanceof Error ? cause.message : String(cause) },
                'Unit choice reminder failed; continuing'
            );
        }
    }
    return summary;
}
