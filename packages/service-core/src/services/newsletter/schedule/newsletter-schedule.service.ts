import type { NewsletterScheduleRecurrence } from '@repo/schemas';
import {
    CreateNewsletterScheduleSchema,
    CreateNewsletterScheduleVersionSchema,
    createNewsletterScheduleVersionSchema,
    NewsletterScheduleAdminSearchSchema,
    NewsletterScheduleParamsSchema,
    NewsletterScheduleRecurrenceInputSchema,
    NewsletterScheduleSendModeEnum,
    NewsletterScheduleVersionInputSchema,
    RenameNewsletterScheduleRequestSchema,
    ServiceErrorCode
} from '@repo/schemas';
import type { z } from 'zod';
import type { Actor, ServiceContext } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import {
    applyScheduleControl,
    backfillPausedSlots,
    NewsletterScheduleControls
} from './newsletter-schedule.controls.js';
import {
    checkCanManageSchedule,
    checkCanViewSchedule,
    checkCanWriteSchedule
} from './newsletter-schedule.permissions.js';
import {
    insertSchedule,
    listSchedules,
    readCurrentVersion,
    readRecurrence,
    readSchedule,
    readScheduleBodies,
    recurrenceColumns,
    updateSchedule,
    writeSchedule,
    writeVersion
} from './newsletter-schedule.repository.js';
import { intervalHours, nextSlotAt } from './recurrence.js';
import { scheduleError } from './schedule-errors.js';

function requireAuto({ sendMode }: { readonly sendMode: string }): void {
    if (sendMode !== NewsletterScheduleSendModeEnum.AUTO) {
        throw scheduleError({ reason: 'SEND_MODE_NOT_AVAILABLE' });
    }
}

function limitDate({ value }: { readonly value?: Date | string | null }): Date | null {
    return typeof value === 'string' ? new Date(value) : (value ?? null);
}

function scheduleTiming({
    recurrence,
    now,
    endsAt,
    capped
}: {
    readonly recurrence: NewsletterScheduleRecurrence;
    readonly now: Date;
    readonly endsAt: Date | null;
    readonly capped: boolean;
}) {
    const next = nextSlotAt({ recurrence, after: now });
    const reason = capped ? 'max_editions' : endsAt && next > endsAt ? 'ends_at' : null;
    return reason
        ? {
              state: 'ended' as const,
              endedAt: now,
              endedReason: reason,
              nextSlotAt: null,
              nextActionAt: null
          }
        : { nextSlotAt: next, nextActionAt: next };
}

/** Manages recurring newsletter templates and their immutable content versions. */
export class NewsletterScheduleService extends NewsletterScheduleControls {
    /** Change the display name without creating a content version. */
    async rename(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleParamsSchema> &
            z.input<typeof RenameNewsletterScheduleRequestSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'rename',
            input: { ...input, actor },
            schema: NewsletterScheduleParamsSchema.extend(
                RenameNewsletterScheduleRequestSchema.shape
            ),
            authorize: checkCanWriteSchedule,
            ctx,
            execute: ({ scheduleId, name }, _actor, ctx) =>
                writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await readSchedule({ scheduleId, tx, lock: true });
                        return applyScheduleControl({
                            schedule,
                            tx,
                            patch: { name, updatedAt: this.now() }
                        });
                    }
                })
        });
    }

    /** Create a paused template and its first immutable version atomically. */
    async create(
        actor: Actor,
        input: z.input<typeof CreateNewsletterScheduleSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'create',
            input: { ...input, actor },
            schema: CreateNewsletterScheduleSchema,
            authorize: checkCanWriteSchedule,
            ctx,
            execute: async ({ name, recurrence, version, endsAt, maxEditions }, actor, ctx) => {
                const sendMode = version.sendMode ?? NewsletterScheduleSendModeEnum.AUTO;
                requireAuto({ sendMode });
                return writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await insertSchedule({
                            tx,
                            values: {
                                name,
                                ...recurrenceColumns({ recurrence }),
                                createdBy: actor.id,
                                endsAt: limitDate({ value: endsAt }),
                                maxEditions
                            }
                        });
                        return writeVersion({
                            scheduleId: schedule.id,
                            versionNumber: 1,
                            input: { ...version, sendMode },
                            createdBy: actor.id,
                            tx
                        });
                    }
                });
            }
        });
    }

    /** Fetch a live template, its current version and localized bodies. */
    async get(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleParamsSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'get',
            input: { ...input, actor },
            schema: NewsletterScheduleParamsSchema,
            authorize: checkCanViewSchedule,
            ctx,
            execute: async ({ scheduleId }, _actor, { tx }) => {
                const schedule = await readSchedule({ scheduleId, tx });
                const version = await readCurrentVersion({ schedule, tx });
                const bodies = await readScheduleBodies({ versionId: version.id, tx });
                return { schedule, version, bodies };
            }
        });
    }

    /** List live templates by state and name. */
    async list(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleAdminSearchSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'list',
            input: { ...input, actor },
            schema: NewsletterScheduleAdminSearchSchema,
            authorize: checkCanViewSchedule,
            ctx,
            execute: async (input, _actor, { tx }) => {
                return listSchedules({ input, tx });
            }
        });
    }

    /** Append a complete version, serializing writers on the template row. */
    async createVersion(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleVersionInputSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'createVersion',
            input: { ...input, actor },
            schema: NewsletterScheduleVersionInputSchema,
            authorize: checkCanWriteSchedule,
            ctx,
            execute: async ({ scheduleId, version, expectedVersionId }, actor, ctx) => {
                return writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await readSchedule({ scheduleId, tx, lock: true });
                        const current = await readCurrentVersion({ schedule, tx });
                        if (current.id !== expectedVersionId)
                            throw scheduleError({ reason: 'SCHEDULE_VERSION_CONFLICT' });
                        if (current.sendMode !== version.sendMode)
                            checkCanManageSchedule({ actor });
                        requireAuto({ sendMode: version.sendMode });
                        const { frequency } = readRecurrence({ schedule });
                        const parsed = createNewsletterScheduleVersionSchema({
                            frequency
                        }).safeParse({
                            ...version,
                            // Older editors omit the field; explicit null disables segmentation.
                            segmentBy:
                                version.segmentBy === undefined
                                    ? current.segmentBy
                                    : version.segmentBy
                        });
                        if (!parsed.success)
                            throw new ServiceError(
                                ServiceErrorCode.VALIDATION_ERROR,
                                parsed.error.issues[0]?.message ?? 'Invalid schedule version',
                                { issues: parsed.error.issues }
                            );
                        return writeVersion({
                            scheduleId,
                            versionNumber: current.versionNumber + 1,
                            input: parsed.data,
                            createdBy: actor.id,
                            tx
                        });
                    }
                });
            }
        });
    }

    /** Replace recurrence, without changing past runs or starting an inactive template. */
    async changeRecurrence(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleRecurrenceInputSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'changeRecurrence',
            input: { ...input, actor },
            schema: NewsletterScheduleRecurrenceInputSchema,
            authorize: checkCanManageSchedule,
            ctx,
            execute: async ({ scheduleId, data }, _actor, ctx) => {
                return writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await readSchedule({ scheduleId, tx, lock: true });
                        if (schedule.state === 'ended')
                            throw scheduleError({ reason: 'SCHEDULE_ENDED' });
                        const version = await readCurrentVersion({ schedule, tx });
                        if (version.catchUpWindowHours > intervalHours(data.recurrence)) {
                            throw new ServiceError(
                                ServiceErrorCode.VALIDATION_ERROR,
                                'Catch-up window must not exceed the recurrence interval'
                            );
                        }
                        const now = this.now();
                        const endsAt =
                            data.endsAt === undefined
                                ? schedule.endsAt
                                : limitDate({ value: data.endsAt });
                        const maxEditions =
                            data.maxEditions === undefined
                                ? schedule.maxEditions
                                : data.maxEditions;
                        if (schedule.state === 'paused' && schedule.pausedAt)
                            await backfillPausedSlots({ schedule, version, now, tx });
                        const timing =
                            schedule.state === 'active'
                                ? scheduleTiming({
                                      recurrence: data.recurrence,
                                      now,
                                      endsAt,
                                      capped:
                                          maxEditions !== null &&
                                          schedule.editionsSent >= maxEditions
                                  })
                                : schedule.activatedAt
                                  ? (() => {
                                        const next = nextSlotAt({
                                            recurrence: data.recurrence,
                                            after: now
                                        });
                                        return { nextSlotAt: next, nextActionAt: next };
                                    })()
                                  : { nextSlotAt: null, nextActionAt: null };
                        return updateSchedule({
                            scheduleId,
                            tx,
                            patch: {
                                ...recurrenceColumns({ recurrence: data.recurrence }),
                                endsAt,
                                maxEditions,
                                ...timing,
                                updatedAt: now
                            }
                        });
                    }
                });
            }
        });
    }

    /** Activate a template that has never been activated. */
    async activate(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleParamsSchema>,
        ctx?: ServiceContext
    ) {
        return this.start({ actor, input, ctx, resume: false });
    }

    /** Resume a previously activated, paused template at a future slot. */
    async resume(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleParamsSchema>,
        ctx?: ServiceContext
    ) {
        return this.start({ actor, input, ctx, resume: true });
    }

    private async start({
        actor,
        input,
        ctx,
        resume
    }: {
        readonly actor: Actor;
        readonly input: z.input<typeof NewsletterScheduleParamsSchema>;
        readonly ctx?: ServiceContext;
        readonly resume: boolean;
    }) {
        return this.runWithLoggingAndValidation({
            methodName: resume ? 'resume' : 'activate',
            input: { ...input, actor },
            schema: NewsletterScheduleParamsSchema,
            ctx,
            authorize: checkCanManageSchedule,
            execute: async ({ scheduleId }, _actor, ctx) => {
                return writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await readSchedule({ scheduleId, tx, lock: true });
                        if (schedule.state === 'ended')
                            throw scheduleError({ reason: 'SCHEDULE_ENDED' });
                        if (
                            schedule.state !== 'paused' ||
                            (schedule.activatedAt !== null) !== resume
                        ) {
                            throw scheduleError({ reason: 'SCHEDULE_NOT_PAUSED' });
                        }
                        const version = await readCurrentVersion({ schedule, tx });
                        requireAuto(version);
                        const now = this.now();
                        if (resume) await backfillPausedSlots({ schedule, version, now, tx });
                        const timing = scheduleTiming({
                            recurrence: readRecurrence({ schedule }),
                            now,
                            endsAt: schedule.endsAt,
                            capped:
                                schedule.maxEditions !== null &&
                                schedule.editionsSent >= schedule.maxEditions
                        });
                        return applyScheduleControl({
                            schedule,
                            tx,
                            patch: {
                                state: 'active',
                                activatedAt: schedule.activatedAt ?? now,
                                pausedAt: null,
                                ...timing,
                                updatedAt: now
                            }
                        });
                    }
                });
            }
        });
    }

    /** Copy only the editable current template into a new paused schedule. */
    async duplicate(
        actor: Actor,
        input: z.input<typeof NewsletterScheduleParamsSchema>,
        ctx?: ServiceContext
    ) {
        return this.runWithLoggingAndValidation({
            methodName: 'duplicate',
            input: { ...input, actor },
            schema: NewsletterScheduleParamsSchema,
            ctx,
            authorize: checkCanWriteSchedule,
            execute: async ({ scheduleId }, actor, ctx) => {
                return writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const original = await readSchedule({ scheduleId, tx });
                        const version = await readCurrentVersion({ schedule: original, tx });
                        requireAuto(version);
                        const bodies = await readScheduleBodies({ versionId: version.id, tx });
                        const copy = await insertSchedule({
                            tx,
                            values: {
                                name: original.name,
                                createdBy: actor.id,
                                ...recurrenceColumns({
                                    recurrence: readRecurrence({ schedule: original })
                                }),
                                maxEditions: original.maxEditions,
                                duplicatedFromId: scheduleId
                            }
                        });
                        const input = CreateNewsletterScheduleVersionSchema.parse({
                            sendMode: version.sendMode,
                            contentType: version.contentType,
                            softCapPolicy: version.softCapPolicy,
                            segmentBy: version.segmentBy,
                            enabledLocales: version.enabledLocales,
                            blocks: version.blocks,
                            catchUpWindowHours: version.catchUpWindowHours,
                            reviewWindowHours: version.reviewWindowHours,
                            bodies: bodies.map(({ locale, subject, publicName, bodyJson }) => ({
                                locale,
                                subject,
                                publicName,
                                bodyJson
                            }))
                        });
                        return writeVersion({
                            scheduleId: copy.id,
                            versionNumber: 1,
                            input: { ...input, catchUpWindowHours: version.catchUpWindowHours },
                            createdBy: actor.id,
                            tx
                        });
                    }
                });
            }
        });
    }
}
