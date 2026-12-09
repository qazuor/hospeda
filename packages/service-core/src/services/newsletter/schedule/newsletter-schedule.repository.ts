import type { SelectNewsletterSchedule } from '@repo/db';
import {
    getDb,
    newsletterScheduleBodies,
    newsletterSchedules,
    newsletterScheduleVersions,
    safeIlike
} from '@repo/db';
import type {
    CreateNewsletterScheduleVersion,
    NewsletterScheduleAdminSearch,
    NewsletterScheduleRecurrence
} from '@repo/schemas';
import { RecurrenceSchema, ServiceErrorCode } from '@repo/schemas';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { withServiceTransaction } from '../../../utils/transaction.js';

type Tx = NonNullable<ServiceContext['tx']>;
const live = () => isNull(newsletterSchedules.deletedAt);

/** Reuse an outer transaction if present; otherwise open one. */
export async function writeSchedule<T>({
    ctx,
    write
}: {
    readonly ctx: ServiceContext;
    readonly write: (tx: Tx) => Promise<T>;
}): Promise<T> {
    if (ctx.tx) return write(ctx.tx);
    return withServiceTransaction(async ({ tx }) => {
        if (!tx) throw new Error('Missing schedule transaction');
        return write(tx);
    }, ctx);
}

/** Convert the validated discriminated union to nullable storage columns. */
export function recurrenceColumns({
    recurrence
}: {
    readonly recurrence: NewsletterScheduleRecurrence;
}) {
    return {
        ...recurrence,
        weekday: recurrence.frequency === 'weekly' ? recurrence.weekday : null,
        dayOfMonth: recurrence.frequency === 'monthly' ? recurrence.dayOfMonth : null
    };
}

/** Read the recurrence discriminator and only its applicable fields. */
export function readRecurrence({
    schedule
}: {
    readonly schedule: SelectNewsletterSchedule;
}): NewsletterScheduleRecurrence {
    return RecurrenceSchema.parse({
        frequency: schedule.frequency,
        timeOfDayMinutes: schedule.timeOfDayMinutes,
        ...(schedule.frequency === 'weekly' ? { weekday: schedule.weekday } : {}),
        ...(schedule.frequency === 'monthly' ? { dayOfMonth: schedule.dayOfMonth } : {})
    });
}

/** Fetch a live template, optionally locking it before a state or version change. */
export async function readSchedule({
    scheduleId,
    tx,
    lock = false,
    includeDeleted = false
}: {
    readonly scheduleId: string;
    readonly tx?: Tx;
    readonly lock?: boolean;
    readonly includeDeleted?: boolean;
}): Promise<SelectNewsletterSchedule> {
    const query = (tx ?? getDb())
        .select()
        .from(newsletterSchedules)
        .where(and(eq(newsletterSchedules.id, scheduleId), includeDeleted ? undefined : live()));
    const [schedule] = await (lock ? query.for('update') : query);
    if (!schedule)
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Newsletter schedule not found');
    return schedule;
}

/** Read the immutable current version captured by the template row. */
export async function readCurrentVersion({
    schedule,
    tx
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly tx?: Tx;
}) {
    const [version] = schedule.currentVersionId
        ? await (tx ?? getDb())
              .select()
              .from(newsletterScheduleVersions)
              .where(eq(newsletterScheduleVersions.id, schedule.currentVersionId))
        : [];
    if (!version) throw new Error('Newsletter schedule has no current version');
    return version;
}

/** Read all localized bodies of an immutable version. */
export async function readScheduleBodies({
    versionId,
    tx
}: {
    readonly versionId: string;
    readonly tx?: Tx;
}) {
    return (tx ?? getDb())
        .select()
        .from(newsletterScheduleBodies)
        .where(eq(newsletterScheduleBodies.versionId, versionId))
        .orderBy(newsletterScheduleBodies.locale);
}

/** Insert an immutable version and its bodies, then point the template at it. */
export async function writeVersion({
    scheduleId,
    versionNumber,
    input,
    createdBy,
    tx
}: {
    readonly scheduleId: string;
    readonly versionNumber: number;
    readonly input: CreateNewsletterScheduleVersion & { readonly catchUpWindowHours: number };
    readonly createdBy: string;
    readonly tx: Tx;
}) {
    const { bodies: bodyInputs, ...settings } = input;
    const [version] = await tx
        .insert(newsletterScheduleVersions)
        .values({
            ...settings,
            reviewWindowHours: settings.reviewWindowHours ?? null,
            scheduleId,
            versionNumber,
            createdBy
        })
        .returning();
    if (!version) throw new Error('Version insert returned no row');
    const bodies = await tx
        .insert(newsletterScheduleBodies)
        .values(bodyInputs.map((body) => ({ ...body, versionId: version.id })))
        .returning();
    const schedule = await updateSchedule({
        scheduleId,
        tx,
        patch: { currentVersionId: version.id }
    });
    return { schedule, version, bodies };
}

/** Insert a paused template before attaching its first version. */
export async function insertSchedule({
    tx,
    values
}: {
    readonly tx: Tx;
    readonly values: typeof newsletterSchedules.$inferInsert;
}) {
    const [schedule] = await tx
        .insert(newsletterSchedules)
        .values({ ...values, state: 'paused' })
        .returning();
    if (!schedule) throw new Error('Schedule insert returned no row');
    return schedule;
}

/** Update a live row already owned by the transaction. */
export async function updateSchedule({
    scheduleId,
    patch,
    tx
}: {
    readonly scheduleId: string;
    readonly patch: Partial<typeof newsletterSchedules.$inferInsert>;
    readonly tx: Tx;
}) {
    const [schedule] = await tx
        .update(newsletterSchedules)
        .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
        .where(and(eq(newsletterSchedules.id, scheduleId), live()))
        .returning();
    if (!schedule)
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Newsletter schedule not found');
    return schedule;
}

/** Paginate live templates with stable ordering and literal name search. */
export async function listSchedules({
    input,
    tx
}: {
    readonly input: NewsletterScheduleAdminSearch;
    readonly tx?: Tx;
}) {
    const { page, pageSize, state, search } = input;
    const db = tx ?? getDb();
    const where = and(
        live(),
        state ? eq(newsletterSchedules.state, state) : undefined,
        search ? safeIlike(newsletterSchedules.name, search) : undefined
    );
    const [items, totals] = await Promise.all([
        db
            .select()
            .from(newsletterSchedules)
            .where(where)
            .orderBy(desc(newsletterSchedules.createdAt), desc(newsletterSchedules.id))
            .limit(pageSize)
            .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(newsletterSchedules).where(where)
    ]);
    return { items, total: totals[0]?.total ?? 0, page, pageSize };
}
