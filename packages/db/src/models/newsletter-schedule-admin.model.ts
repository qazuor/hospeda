import { and, asc, count, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import { getDb } from '../client.ts';
import { SYSTEM_USER_ID } from '../constants/index.ts';
import { newsletterCampaigns as campaigns } from '../schemas/newsletter/newsletter_campaigns.dbschema.ts';
import { newsletterScheduleBodies as bodies } from '../schemas/newsletter/newsletter_schedule_bodies.dbschema.ts';
import { newsletterScheduleRunItems as items } from '../schemas/newsletter/newsletter_schedule_run_items.dbschema.ts';
import type { InsertNewsletterScheduleRun } from '../schemas/newsletter/newsletter_schedule_runs.dbschema.ts';
import { newsletterScheduleRuns as runs } from '../schemas/newsletter/newsletter_schedule_runs.dbschema.ts';
import { newsletterScheduleVersions as versions } from '../schemas/newsletter/newsletter_schedule_versions.dbschema.ts';
import { newsletterSchedules as schedules } from '../schemas/newsletter/newsletter_schedules.dbschema.ts';
import { users } from '../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../types.ts';

type Page = {
    readonly scheduleId: string;
    readonly page: number;
    readonly pageSize: number;
};

/** Persistence for admin schedule mutations and parent-scoped history reads. */
export class NewsletterScheduleAdminModel {
    /** Seed a system template once, in the caller's transaction. Never overwrite operator changes. */
    async seedSystemTemplate(input: {
        readonly tx: DrizzleClient;
        readonly schedule: Omit<typeof schedules.$inferInsert, 'createdBy'>;
        readonly version: Omit<
            typeof versions.$inferInsert,
            'scheduleId' | 'versionNumber' | 'createdBy'
        >;
        readonly bodies: readonly Omit<typeof bodies.$inferInsert, 'versionId'>[];
    }): Promise<boolean> {
        const { tx } = input;
        const [owner] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, SYSTEM_USER_ID), isNull(users.deletedAt)));
        if (!owner) throw new Error(`Newsletter seed requires the system user ${SYSTEM_USER_ID}`);
        const [schedule] = await tx
            .insert(schedules)
            .values({ ...input.schedule, state: 'paused', createdBy: owner.id })
            .onConflictDoNothing({ target: schedules.id })
            .returning({ id: schedules.id });
        if (!schedule) return false;
        const [version] = await tx
            .insert(versions)
            .values({
                ...input.version,
                scheduleId: schedule.id,
                versionNumber: 1,
                createdBy: owner.id
            })
            .returning({ id: versions.id });
        if (!version) throw new Error('Newsletter seed version insert failed');
        await tx
            .insert(bodies)
            .values(input.bodies.map((body) => ({ ...body, versionId: version.id })));
        await tx
            .update(schedules)
            .set({ currentVersionId: version.id })
            .where(eq(schedules.id, schedule.id));
        return true;
    }
    /** Apply a control only to a live template still in the expected state. */
    async updateFromState({
        scheduleId,
        state,
        patch,
        tx
    }: {
        readonly scheduleId: string;
        readonly state: typeof schedules.$inferSelect.state;
        readonly patch: Partial<typeof schedules.$inferInsert>;
        readonly tx: DrizzleClient;
    }) {
        const [row] = await tx
            .update(schedules)
            .set(patch)
            .where(
                and(
                    eq(schedules.id, scheduleId),
                    eq(schedules.state, state),
                    isNull(schedules.deletedAt)
                )
            )
            .returning();
        return row;
    }

    /** Check all runs, independently of the latest history row, under the caller's schedule lock. */
    async findInFlightRun({
        scheduleId,
        tx
    }: {
        readonly scheduleId: string;
        readonly tx: DrizzleClient;
    }) {
        const [run] = await tx
            .select({ id: runs.id })
            .from(runs)
            .where(
                and(eq(runs.scheduleId, scheduleId), inArray(runs.status, ['claimed', 'generated']))
            )
            .limit(1);
        return run;
    }

    /** Find recorded slot instants within the backfill interval, without assuming a gap-free history. */
    async recordedSlotTimes({
        scheduleId,
        from,
        through,
        tx
    }: {
        readonly scheduleId: string;
        readonly from: Date;
        readonly through: Date;
        readonly tx: DrizzleClient;
    }) {
        const rows = await tx
            .select({ slotAt: runs.slotAt })
            .from(runs)
            .where(
                and(
                    eq(runs.scheduleId, scheduleId),
                    gte(runs.slotAt, from),
                    lte(runs.slotAt, through)
                )
            );
        return new Set(rows.map(({ slotAt }) => slotAt.getTime()));
    }

    /** Insert terminal history without overwriting slots already recorded by the tick. */
    async insertBackfilledSlots({
        rows,
        tx
    }: {
        readonly rows: readonly InsertNewsletterScheduleRun[];
        readonly tx: DrizzleClient;
    }) {
        let consumedSkipNext = false;
        for (let offset = 0; offset < rows.length; offset += 500) {
            const inserted = await tx
                .insert(runs)
                .values(rows.slice(offset, offset + 500))
                .onConflictDoNothing({ target: [runs.scheduleId, runs.slotAt] })
                .returning({ reason: runs.statusReason });
            consumedSkipNext ||= inserted.some(({ reason }) => reason === 'skip_next_run');
        }
        return { consumedSkipNext };
    }

    private readHistory<T>({
        scheduleId,
        read
    }: {
        readonly scheduleId: string;
        readonly read: (input: { readonly tx: DrizzleClient }) => Promise<T>;
    }) {
        return getDb().transaction(
            async (tx) => {
                const [parent] = await tx
                    .select({ id: schedules.id })
                    .from(schedules)
                    .where(and(eq(schedules.id, scheduleId), isNull(schedules.deletedAt)));
                return parent ? read({ tx }) : undefined;
            },
            { isolationLevel: 'repeatable read', accessMode: 'read only' }
        );
    }

    /** Page immutable versions, newest first. */
    async listVersions({ scheduleId, page, pageSize }: Page) {
        return this.readHistory({
            scheduleId,
            read: async ({ tx }) => {
                const where = eq(versions.scheduleId, scheduleId);
                const rows = await tx
                    .select()
                    .from(versions)
                    .where(where)
                    .orderBy(desc(versions.versionNumber))
                    .limit(pageSize)
                    .offset((page - 1) * pageSize);
                const [total] = await tx.select({ total: count() }).from(versions).where(where);
                return { items: rows, total: total?.total ?? 0, page, pageSize };
            }
        });
    }

    /** Read a version only within the requested schedule. */
    async findVersion({
        scheduleId,
        versionId,
        tx
    }: {
        readonly scheduleId: string;
        readonly versionId: string;
        readonly tx?: DrizzleClient;
    }) {
        const [row] = await (tx ?? getDb())
            .select()
            .from(versions)
            .where(and(eq(versions.scheduleId, scheduleId), eq(versions.id, versionId)));
        return row;
    }

    /** Page runs by slot descending, with optional terminal or in-flight status filter. */
    async listRuns({
        scheduleId,
        page,
        pageSize,
        status
    }: Page & {
        readonly status?: typeof runs.$inferSelect.status;
    }) {
        return this.readHistory({
            scheduleId,
            read: async ({ tx }) => {
                const where = and(
                    eq(runs.scheduleId, scheduleId),
                    status ? eq(runs.status, status) : undefined
                );
                const rows = await tx
                    .select({ run: runs, versionNumber: versions.versionNumber })
                    .from(runs)
                    .innerJoin(versions, eq(runs.versionId, versions.id))
                    .where(where)
                    .orderBy(desc(runs.slotAt))
                    .limit(pageSize)
                    .offset((page - 1) * pageSize);
                const [total] = await tx.select({ total: count() }).from(runs).where(where);
                return {
                    items: rows.map(({ run, versionNumber }) => ({ ...run, versionNumber })),
                    total: total?.total ?? 0,
                    page,
                    pageSize
                };
            }
        });
    }

    /** Read a run and its references from a single snapshot of the requested live schedule. */
    async findRun({ scheduleId, runId }: { readonly scheduleId: string; readonly runId: string }) {
        return getDb().transaction(
            async (tx) => {
                const [row] = await tx
                    .select({ run: runs, versionNumber: versions.versionNumber })
                    .from(runs)
                    .innerJoin(versions, eq(runs.versionId, versions.id))
                    .innerJoin(schedules, eq(runs.scheduleId, schedules.id))
                    .where(
                        and(
                            eq(schedules.id, scheduleId),
                            isNull(schedules.deletedAt),
                            eq(runs.id, runId)
                        )
                    );
                if (!row) return undefined;
                const runItems = await tx
                    .select()
                    .from(items)
                    .where(eq(items.runId, runId))
                    .orderBy(asc(items.position), asc(items.id));
                const runCampaigns = await tx
                    .select({
                        id: campaigns.id,
                        locale: campaigns.localeFilter,
                        segmentKey: campaigns.segmentKey,
                        status: campaigns.status,
                        enqueuedAt: campaigns.enqueuedAt
                    })
                    .from(campaigns)
                    .where(eq(campaigns.runId, runId))
                    .orderBy(asc(campaigns.localeFilter), asc(campaigns.segmentKey));
                return {
                    run: { ...row.run, versionNumber: row.versionNumber },
                    runItems,
                    runCampaigns
                };
            },
            { isolationLevel: 'repeatable read', accessMode: 'read only' }
        );
    }
}
