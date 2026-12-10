import { and, count, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    newsletterScheduleBodies as bodies,
    newsletterCampaigns as campaigns,
    newsletterCampaignDeliveries as deliveries,
    newsletterScheduleOptouts as optouts,
    newsletterScheduleRuns as runs,
    newsletterSchedules as schedules,
    newsletterSubscribers as subscribers
} from '../../schemas/newsletter/index.ts';

const ownSubscription = (userId: string) =>
    and(
        eq(subscribers.userId, userId),
        eq(subscribers.channel, 'email'),
        isNull(subscribers.deletedAt)
    );

// Prefer the subscriber's locale, then Spanish. For templates without either,
// use a public name from the same version rather than leaking the internal name.
const currentPublicName = sql<string>`coalesce((
    select b.public_name from ${bodies} b
    where b.version_id = ${schedules.currentVersionId}
    order by case when b.locale = ${subscribers.locale} then 0 when b.locale = 'es' then 1 else 2 end, b.locale
    limit 1
), '')`;

/** Persistence for per-template subscriber preferences. */
export class NewsletterScheduleOptOutModel {
    /** Find subscribers who already received this template, regardless of version or segment. */
    async findPriorRecipients(input: {
        readonly scheduleId: string;
        readonly campaignId: string;
        readonly subscriberIds: readonly string[];
    }) {
        if (!input.subscriberIds.length) return [];
        return getDb()
            .selectDistinct({ subscriberId: deliveries.subscriberId })
            .from(deliveries)
            .innerJoin(campaigns, eq(campaigns.id, deliveries.campaignId))
            .where(
                and(
                    eq(campaigns.scheduleId, input.scheduleId),
                    ne(campaigns.id, input.campaignId),
                    inArray(deliveries.subscriberId, [...input.subscriberIds]),
                    isNotNull(deliveries.deliveredAt)
                )
            );
    }
    /** Record a preference once, without changing global subscription state. */
    async record(input: {
        readonly subscriberId: string;
        readonly scheduleId: string;
        readonly channel: 'email' | 'whatsapp';
    }) {
        return getDb().transaction(async (tx) => {
            const [target] = await tx
                .select({ publicName: currentPublicName })
                .from(subscribers)
                .innerJoin(schedules, eq(schedules.id, input.scheduleId))
                .where(
                    and(
                        eq(subscribers.id, input.subscriberId),
                        eq(subscribers.channel, input.channel),
                        isNull(subscribers.deletedAt),
                        isNull(schedules.deletedAt)
                    )
                )
                .for('key share');
            if (!target) return undefined;
            const inserted = await tx
                .insert(optouts)
                .values({ subscriberId: input.subscriberId, scheduleId: input.scheduleId })
                .onConflictDoNothing()
                .returning({ scheduleId: optouts.scheduleId });
            return { publicName: target.publicName, inserted: inserted.length > 0 };
        });
    }

    /** List the session user's current email subscription preferences. */
    async listOwn({ userId }: { readonly userId: string }) {
        return getDb()
            .select({
                scheduleId: optouts.scheduleId,
                optedOutAt: optouts.createdAt,
                publicName: currentPublicName,
                subscriberStatus: subscribers.status
            })
            .from(optouts)
            .innerJoin(subscribers, eq(subscribers.id, optouts.subscriberId))
            .innerJoin(schedules, eq(schedules.id, optouts.scheduleId))
            .where(and(ownSubscription(userId), isNull(schedules.deletedAt)))
            .orderBy(optouts.createdAt, optouts.scheduleId);
    }

    /** Delete using the session user's ownership predicate in the same statement. */
    async revertOwn(input: { readonly userId: string; readonly scheduleId: string }) {
        const db = getDb();
        const owned = db
            .select({ id: subscribers.id })
            .from(subscribers)
            .where(ownSubscription(input.userId));
        const rows = await db
            .delete(optouts)
            .where(
                and(eq(optouts.scheduleId, input.scheduleId), inArray(optouts.subscriberId, owned))
            )
            .returning({ scheduleId: optouts.scheduleId });
        return rows.length > 0;
    }

    /** Count preferences for a single template. */
    async countBySchedule({ scheduleId }: { readonly scheduleId: string }) {
        const [row] = await getDb()
            .select({ total: count() })
            .from(optouts)
            .where(eq(optouts.scheduleId, scheduleId));
        return row?.total ?? 0;
    }

    /** Read only the preferences relevant to this batch. */
    async findForBatch(input: { readonly scheduleId: string; readonly subscriberIds: string[] }) {
        return getDb()
            .select({ subscriberId: optouts.subscriberId })
            .from(optouts)
            .where(
                and(
                    eq(optouts.scheduleId, input.scheduleId),
                    inArray(optouts.subscriberId, input.subscriberIds)
                )
            );
    }

    /** Finalize scoped opt-outs before sending without overwriting terminal deliveries. */
    async skipPendingDeliveries({
        deliveryIds,
        db = getDb()
    }: {
        readonly deliveryIds: readonly string[];
        readonly db?: Pick<ReturnType<typeof getDb>, 'update'>;
    }): Promise<void> {
        if (deliveryIds.length === 0) return;
        await db
            .update(deliveries)
            .set({ status: 'skipped', updatedAt: new Date() })
            .where(and(eq(deliveries.status, 'pending'), inArray(deliveries.id, deliveryIds)));
    }

    /** Read the name from the immutable version captured by the run. */
    async findRunPublicName(input: { readonly runId: string; readonly locale: string }) {
        const [row] = await getDb()
            .select({ publicName: bodies.publicName })
            .from(runs)
            .innerJoin(bodies, eq(bodies.versionId, runs.versionId))
            .where(and(eq(runs.id, input.runId), eq(bodies.locale, input.locale)));
        return row?.publicName;
    }
}
