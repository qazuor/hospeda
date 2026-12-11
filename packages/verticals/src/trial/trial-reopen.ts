import { type Clock, CoverageArgsSchema, UserIdSchema } from '@repo/billing-verticals-contract';
import { type PermissionEnum, TrialStatusEnum, type Vertical } from '@repo/schemas';
import { resolveAdministrativeActionStep } from '../authorization/administrative-action-step';
import { isAdministrativeActionPermitted } from '../authorization/administrative-actions';
import { computePreExpiryMilestones, TRIAL_DEADLINES_VERSION } from './trial-deadlines';
import type {
    TrialAfterCommit,
    TrialMachineUnitOfWork,
    TrialPostCommitNotices
} from './trial-machine-types';
import { InvalidTrialMachineInputError } from './trial-machine-types';
import { runAfterCommit } from './trial-post-commit';

const DAY_MS = 86_400_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Input sanity bound of a reopen (HOS-2966 OD-2): not a business ceiling. */
export const TRIAL_REOPEN_MAX_DAYS = 365;

/** Outcome of the administrative T9 action (HOS-2966). */
export type AdminTrialReopenResult =
    | {
          readonly reopened: true;
          readonly previousEndsAt: Date;
          readonly endsAt: Date;
          /** Rounded on purpose: `endsAt` is `now + days`, not whole days from `startedAt`. */
          readonly totalDays: number;
          readonly notices: TrialPostCommitNotices;
      }
    | { readonly reopened: false; readonly reason: 'FORBIDDEN' | 'NO_TRIAL' }
    | {
          readonly reopened: false;
          readonly reason: 'NOT_EXPIRED';
          /** The status the trial is actually in, so the caller can say why nothing changed. */
          readonly status: TrialStatusEnum;
      };

/** Input of {@link reopenTrialByAdmin}. */
export interface AdminTrialReopenInput {
    readonly userId: string;
    readonly vertical: Vertical;
    readonly days: number;
    readonly reason: string;
    readonly actorId: string;
    readonly actorPermissions: readonly PermissionEnum[];
    readonly isSystemActor: boolean;
}

function validateReopenInput(input: AdminTrialReopenInput): void {
    const { userId, vertical, days, reason, actorId } = input;
    const coverage = CoverageArgsSchema.safeParse({ userId, vertical });
    if (!coverage.success) {
        const field = coverage.error.issues[0]?.path[0];
        throw new InvalidTrialMachineInputError({
            field: field === 'vertical' ? 'vertical' : 'userId'
        });
    }
    if (!UUID_PATTERN.test(userId)) {
        throw new InvalidTrialMachineInputError({ field: 'userId' });
    }
    if (!UserIdSchema.safeParse(actorId).success || !UUID_PATTERN.test(actorId)) {
        throw new InvalidTrialMachineInputError({ field: 'actorId' });
    }
    if (!Number.isInteger(days) || days < 1 || days > TRIAL_REOPEN_MAX_DAYS) {
        throw new InvalidTrialMachineInputError({ field: 'days' });
    }
    if (typeof reason !== 'string' || reason.trim().length < 1) {
        throw new InvalidTrialMachineInputError({ field: 'reason' });
    }
}

/**
 * T9 (HOS-2966): reopens an EXPIRED trial with `days` more days counted from now.
 *
 * An explicit, audited exception to «a consumed trial is never returned»
 * (HOS-1352 §10.2), reachable only through administrative action 11. Step 3
 * (`ACC_11`, `TRIAL_EXTEND`, never on the actor's own account, never a system
 * actor) runs before the lock, so a refusal reads and writes nothing. Under the
 * machine lock it moves the row back to `TRIAL_ACTIVE` with
 * `ends_at = now + days` (`started_at` unchanged), withdraws the `RECOVERY`
 * campaign, schedules `PRE_EXPIRY` against the new end and records
 * `trial.reopened`. After commit it emits coverage `CHANGED`, which is what
 * republishes the listings unpublished by billing (PB3).
 *
 * @param args.unitOfWork - Locked transaction runner of the trial machine.
 * @param args.clock - Injected clock; the new end is `clock.now() + days`.
 * @param args.afterCommit - Coverage notice and effective-set invalidation.
 * @param args.input - Subject, vertical, days (1..365), reason and the actor.
 * @returns The new and previous end, or why nothing changed.
 * @throws InvalidTrialMachineInputError when the input is malformed (nothing is read).
 */
export async function reopenTrialByAdmin(args: {
    readonly unitOfWork: TrialMachineUnitOfWork;
    readonly clock: Clock;
    readonly afterCommit: TrialAfterCommit;
    readonly input: AdminTrialReopenInput;
}): Promise<AdminTrialReopenResult> {
    validateReopenInput(args.input);
    const { userId, vertical, days, reason, actorId } = args.input;
    const action = 'ACC_11' as const;
    const step = resolveAdministrativeActionStep({
        action,
        actorId,
        subjectId: userId,
        permitted: isAdministrativeActionPermitted({
            action,
            actorPermissions: args.input.actorPermissions
        }),
        isSystemActor: args.input.isSystemActor
    });
    if (!step.allowed) return { reopened: false, reason: 'FORBIDDEN' } as const;
    const decision = await args.unitOfWork.runLocked({ userId, vertical }, async (tx) => {
        const trial = await tx.findTrialForUpdate({ userId, vertical });
        if (trial === null) return { reopened: false, reason: 'NO_TRIAL' } as const;
        if (trial.status !== TrialStatusEnum.TRIAL_EXPIRED) {
            return { reopened: false, reason: 'NOT_EXPIRED', status: trial.status } as const;
        }
        if (trial.startedAt === null || trial.endsAt === null) {
            throw new Error('Expired trial has no clock');
        }
        const now = args.clock.now();
        const previousEndsAt = trial.endsAt;
        const endsAt = new Date(now.getTime() + days * DAY_MS);
        await tx.reopen({ trialId: trial.id, endsAt });
        await tx.cancelCampaign({
            userId,
            vertical,
            campaign: 'RECOVERY',
            reason: 'trial-reopened'
        });
        await tx.scheduleExpiryCampaign({
            userId,
            vertical,
            endsAt,
            deadlinesVersion: trial.deadlinesVersion ?? TRIAL_DEADLINES_VERSION,
            milestones: computePreExpiryMilestones({ endsAt })
        });
        await tx.recordAdminReopen({
            trialId: trial.id,
            userId,
            vertical,
            actorId,
            reason: reason.trim(),
            days,
            previousEndsAt,
            endsAt,
            occurredAt: now
        });
        return {
            reopened: true,
            previousEndsAt,
            endsAt,
            totalDays: Math.round((endsAt.getTime() - trial.startedAt.getTime()) / DAY_MS)
        } as const;
    });
    if (!decision.reopened) return decision;
    const notices = await runAfterCommit({
        afterCommit: args.afterCommit,
        userId,
        vertical,
        change: 'CHANGED'
    });
    return { ...decision, notices };
}
