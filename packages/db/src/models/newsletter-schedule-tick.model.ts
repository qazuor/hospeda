import { and, desc, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { getDb } from '../client.ts';
import { newsletterCampaignDeliveries as deliveries } from '../schemas/newsletter/newsletter_campaign_deliveries.dbschema.ts';
import { newsletterCampaigns as campaigns } from '../schemas/newsletter/newsletter_campaigns.dbschema.ts';
import type { InsertNewsletterScheduleRunItem } from '../schemas/newsletter/newsletter_schedule_run_items.dbschema.ts';
import { newsletterScheduleRunItems as items } from '../schemas/newsletter/newsletter_schedule_run_items.dbschema.ts';
import { newsletterScheduleRuns as runs } from '../schemas/newsletter/newsletter_schedule_runs.dbschema.ts';
import { newsletterScheduleVersions as versions } from '../schemas/newsletter/newsletter_schedule_versions.dbschema.ts';
import { newsletterSchedules as schedules } from '../schemas/newsletter/newsletter_schedules.dbschema.ts';
import type { DrizzleClient } from '../types.ts';

/** Queries used to select and reconcile recurring newsletter work. */
export class NewsletterScheduleTickModel {
    /** Select the first 50 due live schedules, with a deterministic order for simultaneous slots. */
    async findDue({ now }: { readonly now: Date }) {
        return getDb()
            .select()
            .from(schedules)
            .where(
                and(
                    isNull(schedules.deletedAt),
                    inArray(schedules.state, ['active', 'paused']),
                    lte(schedules.nextActionAt, now)
                )
            )
            .orderBy(schedules.nextActionAt, schedules.id)
            .limit(50);
    }

    /** Find the most recent recorded slot for a schedule. */
    async findLatestRun({
        scheduleId,
        tx
    }: {
        readonly scheduleId: string;
        readonly tx?: DrizzleClient;
    }) {
        const [run] = await (tx ?? getDb())
            .select({ slotAt: runs.slotAt, status: runs.status })
            .from(runs)
            .where(eq(runs.scheduleId, scheduleId))
            .orderBy(desc(runs.slotAt))
            .limit(1);
        return run ?? null;
    }

    /** Find which current candidate IDs appeared in acknowledged snapshots for this schedule and locale. */
    async findAcknowledgedWhatsNewIds({
        scheduleId,
        locale,
        candidateIds
    }: {
        readonly scheduleId: string;
        readonly locale: 'es' | 'en' | 'pt';
        readonly candidateIds: readonly string[];
    }): Promise<string[]> {
        // Filter using the campaign schedule index and run PK before extracting IDs. The
        // immutable run version identifies the source of each frozen block by key.
        if (candidateIds.length === 0) return [];
        const result = await getDb().execute<{ id: string }>(sql`
            SELECT DISTINCT item.value #>> '{}' AS id
            FROM ${campaigns}
            JOIN ${runs} ON ${runs.id} = ${campaigns.runId}
            JOIN ${versions} ON ${versions.id} = ${runs.versionId}
            CROSS JOIN LATERAL jsonb_path_query(${versions.blocks},
                '$[*] ? (@.entityType == "WHATS_NEW").blockKey') AS config(key)
            CROSS JOIN LATERAL jsonb_path_query(${campaigns.resolvedBodyJson},
                '$.blocks[*] ? (@.blockKey == $key && @.hidden == false).itemIds[*] ? (@.type() == "string")',
                jsonb_build_object('key', config.key)) AS item(value)
            WHERE ${campaigns.scheduleId} = ${scheduleId}
              AND ${runs.scheduleId} = ${scheduleId}
              AND ${campaigns.localeFilter} = ${locale}
              AND ${campaigns.enqueuedAt} IS NOT NULL
              AND (item.value #>> '{}') = ANY(${sql.param([...candidateIds])}::text[])
        `);
        return result.rows.map(({ id }) => id);
    }

    /** Find strictly expired claims together with their immutable version configuration. */
    async findStale({ before }: { readonly before: Date }) {
        return getDb()
            .select({ run: runs, blocks: versions.blocks, segmentBy: versions.segmentBy })
            .from(runs)
            .innerJoin(versions, eq(versions.id, runs.versionId))
            .where(and(inArray(runs.status, ['claimed', 'generated']), lt(runs.claimedAt, before)))
            .orderBy(runs.claimedAt, runs.id);
    }

    /** Lock only a still-owned run before reading/locking its campaigns. */
    async lockRun({
        id,
        from,
        tx
    }: {
        readonly id: string;
        readonly from: 'claimed' | 'generated';
        readonly tx: DrizzleClient;
    }) {
        const [row] = await tx
            .select({ id: runs.id })
            .from(runs)
            .where(and(eq(runs.id, id), eq(runs.status, from)))
            .for('update');
        return { owned: Boolean(row) };
    }

    /** Stabilize dispatch state while reconciling; dispatch locks these same campaign rows. */
    async lockCampaigns({ runId, tx }: { readonly runId: string; readonly tx: DrizzleClient }) {
        return tx
            .select({
                id: campaigns.id,
                locale: campaigns.localeFilter,
                status: campaigns.status,
                resolvedBodyJson: campaigns.resolvedBodyJson,
                enqueuedAt: campaigns.enqueuedAt,
                totalRecipients: campaigns.totalRecipients
            })
            .from(campaigns)
            .where(eq(campaigns.runId, runId))
            .orderBy(campaigns.localeFilter, campaigns.id)
            .for('update');
    }

    /** Read the actual reservations, independently of the campaign lifecycle status. */
    async findReservations({
        campaignIds,
        tx
    }: {
        readonly campaignIds: readonly string[];
        readonly tx: DrizzleClient;
    }) {
        if (!campaignIds.length) return [];
        return tx
            .select({
                id: deliveries.id,
                campaignId: deliveries.campaignId,
                status: deliveries.status,
                retryCount: deliveries.retryCount
            })
            .from(deliveries)
            .where(inArray(deliveries.campaignId, [...campaignIds]));
    }

    /** Record the first successful handoff without overwriting a concurrent acknowledgement. */
    async markEnqueued({
        campaignId,
        now,
        tx
    }: {
        readonly campaignId: string;
        readonly now: Date;
        readonly tx?: DrizzleClient;
    }) {
        await (tx ?? getDb())
            .update(campaigns)
            .set({ enqueuedAt: now })
            .where(and(eq(campaigns.id, campaignId), isNull(campaigns.enqueuedAt)));
    }

    /** Make unstarted campaigns unsendable when their run is failed by reconciliation. */
    async cancelDrafts({
        runId,
        now,
        tx
    }: {
        readonly runId: string;
        readonly now: Date;
        readonly tx: DrizzleClient;
    }) {
        return tx
            .update(campaigns)
            .set({ status: 'cancelled', updatedAt: now })
            .where(and(eq(campaigns.runId, runId), eq(campaigns.status, 'draft')))
            .returning({ id: campaigns.id });
    }

    /** Persist the dedup history of the reconciled snapshot in the caller's transaction. */
    async saveItems({
        rows,
        tx
    }: {
        readonly rows: readonly InsertNewsletterScheduleRunItem[];
        readonly tx: DrizzleClient;
    }) {
        if (rows.length) await tx.insert(items).values([...rows]);
        return { inserted: rows.length };
    }
}
