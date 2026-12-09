import {
    getDb,
    newsletterScheduleRunItems as items,
    NewsletterScheduleTickModel,
    newsletterScheduleRuns as runs
} from '@repo/db';
import { and, desc, eq, lt } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import type { BlockHistoryEntry } from '../dynamic/resolution.types.js';

function sentRuns({ scheduleId }: { readonly scheduleId: string }) {
    return and(eq(runs.scheduleId, scheduleId), eq(runs.status, 'sent'));
}

/** Last slot with a confirmed handoff for this locale. */
export async function getLastAcknowledgedSlotAt({
    scheduleId,
    locale,
    beforeSlotAt
}: {
    readonly scheduleId: string;
    readonly locale: 'es' | 'en' | 'pt';
    readonly beforeSlotAt?: Date;
}): Promise<Date | null> {
    return new NewsletterScheduleTickModel().findLastAcknowledgedSlot({
        scheduleId,
        locale,
        beforeSlotAt
    });
}

/** Load dedup history from the last N sent editions, including their empty blocks. */
export async function loadBlockHistory({
    scheduleId,
    maxEditions,
    tx,
    beforeSlotAt
}: {
    readonly scheduleId: string;
    readonly maxEditions: number;
    readonly tx?: ServiceContext['tx'];
    readonly beforeSlotAt?: Date;
}): Promise<BlockHistoryEntry[]> {
    if (maxEditions <= 0) return [];
    const db = tx ?? getDb();
    const recent = db
        .select({ id: runs.id, sentAt: runs.sentAt, slotAt: runs.slotAt })
        .from(runs)
        .where(
            and(sentRuns({ scheduleId }), beforeSlotAt ? lt(runs.slotAt, beforeSlotAt) : undefined)
        )
        .orderBy(desc(runs.sentAt), desc(runs.slotAt))
        .limit(maxEditions)
        .as('recent_editions');
    const rows = await db
        .select({
            runId: recent.id,
            sentAt: recent.sentAt,
            blockKey: items.blockKey,
            entityId: items.entityId
        })
        .from(recent)
        .leftJoin(items, eq(items.runId, recent.id))
        .orderBy(desc(recent.sentAt), desc(recent.slotAt), items.position);

    const keys = new Set<string>();
    const editions = new Map<string, { sentAt: Date; byBlock: Map<string, string[]> }>();
    for (const row of rows) {
        if (!row.sentAt) throw new Error('Sent schedule run is missing its sent timestamp');
        const edition = editions.get(row.runId) ?? {
            sentAt: row.sentAt,
            byBlock: new Map<string, string[]>()
        };
        editions.set(row.runId, edition);
        if (row.blockKey === null || row.entityId === null) continue;
        keys.add(row.blockKey);
        const ids = edition.byBlock.get(row.blockKey) ?? [];
        ids.push(row.entityId);
        edition.byBlock.set(row.blockKey, ids);
    }
    // Empty entries keep a hidden/absent block from extending its lookback to older editions.
    return [...editions.values()].flatMap(({ sentAt, byBlock }) =>
        [...keys].map((blockKey) => ({ blockKey, sentAt, itemIds: byBlock.get(blockKey) ?? [] }))
    );
}
