import { randomUUID } from 'node:crypto';
import type { SelectNewsletterSchedule, SelectNewsletterScheduleVersion } from '@repo/db';
import { NewsletterScheduleAdminModel } from '@repo/db';
import {
    NewsletterScheduleParamsSchema,
    ServiceErrorCode,
    SkipUntilNewsletterScheduleRequestSchema
} from '@repo/schemas';
import type { z } from 'zod';
import { BaseService } from '../../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { classifySlots } from './classify-slots.js';
import { checkCanManageSchedule } from './newsletter-schedule.permissions.js';
import {
    readCurrentVersion,
    readSchedule,
    updateSchedule,
    writeSchedule
} from './newsletter-schedule.repository.js';
import { scheduleError } from './schedule-errors.js';

type Tx = NonNullable<ServiceContext['tx']>;
type Target = z.input<typeof NewsletterScheduleParamsSchema>;
const skipInput = NewsletterScheduleParamsSchema.extend(
    SkipUntilNewsletterScheduleRequestSchema.shape
);
type Control = 'pause' | 'skipNext' | 'skipUntil' | 'end';

/** Refuse a lifecycle change until the run has settled. The schedule must already be locked. */
async function requireNoInFlightRun({
    scheduleId,
    tx
}: {
    readonly scheduleId: string;
    readonly tx: Tx;
}) {
    if (await new NewsletterScheduleAdminModel().findInFlightRun({ scheduleId, tx }))
        throw scheduleError({ reason: 'SCHEDULE_RUN_IN_FLIGHT' });
}

/** Record elapsed unprocessed slots before replacing a paused cursor, without sending late. */
export async function backfillPausedSlots({
    schedule,
    version,
    now,
    tx
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly version: SelectNewsletterScheduleVersion;
    readonly now: Date;
    readonly tx: Tx;
}) {
    const scheduleId = schedule.id;
    await requireNoInFlightRun({ scheduleId, tx });
    if (!schedule.nextSlotAt || schedule.nextSlotAt > now) return;
    const model = new NewsletterScheduleAdminModel();
    const recordedSlotTimes = await model.recordedSlotTimes({
        scheduleId,
        from: schedule.nextSlotAt,
        through: now,
        tx
    });
    const slots = classifySlots({ schedule, version, now, lastRunSlotAt: null, recordedSlotTimes });
    const claimToken = randomUUID();
    const { consumedSkipNext } = await model.insertBackfilledSlots({
        tx,
        rows: slots.map((slot) => ({
            scheduleId,
            versionId: version.id,
            slotAt: slot.slotAt,
            isLate: slot.isLate,
            claimToken,
            // Controls never dispatch elapsed slots, even if the tick could still catch up.
            status: slot.status === 'work' ? 'missed' : slot.status,
            statusReason: slot.status === 'work' ? 'outside_catch_up' : slot.reason,
            claimedAt: now,
            finishedAt: now
        }))
    });
    if (consumedSkipNext) await updateSchedule({ scheduleId, tx, patch: { skipNextRun: false } });
}

/** Apply a guarded update to a template already locked by the caller. */
export async function applyScheduleControl({
    schedule,
    patch,
    tx
}: {
    readonly schedule: SelectNewsletterSchedule;
    readonly patch: Partial<SelectNewsletterSchedule>;
    readonly tx: Tx;
}) {
    const row = await new NewsletterScheduleAdminModel().updateFromState({
        scheduleId: schedule.id,
        state: schedule.state,
        patch,
        tx
    });
    if (!row) throw new ServiceError(ServiceErrorCode.ALREADY_EXISTS, 'Schedule state changed');
    return row;
}

function controlPatch({
    control,
    schedule,
    now,
    until
}: {
    readonly control: Control;
    readonly schedule: SelectNewsletterSchedule;
    readonly now: Date;
    readonly until?: string | null;
}): Partial<SelectNewsletterSchedule> {
    if (schedule.state === 'ended') throw scheduleError({ reason: 'SCHEDULE_ENDED' });
    switch (control) {
        case 'pause':
            if (schedule.state !== 'active') throw scheduleError({ reason: 'SCHEDULE_NOT_ACTIVE' });
            return { state: 'paused', pausedAt: now };
        case 'skipNext':
            return { skipNextRun: true };
        case 'skipUntil': {
            const date = until ? new Date(until) : null;
            if (date && date <= now) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Skip-until must be in the future'
                );
            }
            return { skipUntil: date };
        }
        case 'end':
            return {
                state: 'ended',
                endedAt: now,
                endedReason: 'manual',
                nextSlotAt: null,
                nextActionAt: null
            };
    }
}

/** Minimal lifecycle controls; no control changes an already claimed edition. */
export class NewsletterScheduleControls extends BaseService {
    protected readonly now: () => Date;

    constructor(config: ServiceConfig = {}, options: { readonly now?: () => Date } = {}) {
        super(config, 'newsletterSchedule');
        this.now = options.now ?? (() => new Date());
    }

    /** Pause an active template without clearing its due cursor. */
    pause(actor: Actor, input: Target, ctx?: ServiceContext) {
        return this.control({ actor, input, ctx, control: 'pause' });
    }

    /** Arm the one-shot skip flag. */
    skipNext(actor: Actor, input: Target, ctx?: ServiceContext) {
        return this.control({ actor, input, ctx, control: 'skipNext' });
    }

    /** Set or clear the skip boundary. */
    skipUntil(actor: Actor, input: z.input<typeof skipInput>, ctx?: ServiceContext) {
        return this.control({ actor, input, ctx, control: 'skipUntil' });
    }

    /** Permanently stop scheduling future slots. */
    end(actor: Actor, input: Target, ctx?: ServiceContext) {
        return this.control({ actor, input, ctx, control: 'end' });
    }

    private control({
        actor,
        input,
        ctx,
        control
    }: {
        readonly actor: Actor;
        readonly input: Target & { readonly until?: string | null };
        readonly ctx?: ServiceContext;
        readonly control: Control;
    }) {
        return this.runWithLoggingAndValidation({
            methodName: control,
            input: { ...input, actor },
            schema: control === 'skipUntil' ? skipInput : NewsletterScheduleParamsSchema,
            authorize: checkCanManageSchedule,
            ctx,
            execute: ({ scheduleId, ...data }, _actor, ctx) =>
                writeSchedule({
                    ctx,
                    write: async (tx) => {
                        const schedule = await readSchedule({ scheduleId, tx, lock: true });
                        const now = this.now();
                        const until =
                            'until' in data && typeof data.until === 'string' ? data.until : null;
                        const patch = controlPatch({ control, schedule, now, until });
                        if (
                            control === 'end' &&
                            schedule.state === 'paused' &&
                            schedule.nextSlotAt
                        ) {
                            const version = await readCurrentVersion({ schedule, tx });
                            await backfillPausedSlots({ schedule, version, now, tx });
                        } else if (control === 'pause' || control === 'end') {
                            await requireNoInFlightRun({ scheduleId, tx });
                        }
                        return applyScheduleControl({
                            schedule,
                            tx,
                            patch: { ...patch, updatedAt: now }
                        });
                    }
                })
        });
    }
}
