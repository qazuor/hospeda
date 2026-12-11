import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import type { TrialStatusEnum, Vertical } from '@repo/schemas';
import type { TrialConsumeTransaction, TrialStartTransaction } from './trial-start-types';
import type { TrialReopenGap } from './trial-uncovered-days';

/** Persisted fields needed by the trial machine. */
export interface TrialMachineRow {
    readonly id: string;
    readonly userId: string;
    readonly vertical: Vertical;
    readonly status: TrialStatusEnum;
    readonly startedAt: Date | null;
    readonly endsAt: Date | null;
    readonly deadlinesVersion: number | null;
}

/** Campaigns maintained by trial transitions. */
export type TrialCampaignKind = 'PRE_EXPIRY' | 'RECOVERY';

/** Why a campaign is withdrawn; recorded as `cancelled:<reason>` on the outbox row. */
export type TrialCampaignCancelReason = 'trial-converted' | 'trial-reopened';

/** Transactional trial machine operations under the shared lock. */
export interface TrialMachineTransaction
    extends Pick<TrialStartTransaction, 'scheduleExpiryCampaign'>,
        TrialConsumeTransaction {
    /** Reads the append-only event record to see whether the activation event was exercised. */
    hasExercisedActivationEvent(args: {
        readonly userId: string;
        readonly vertical: Vertical;
    }): Promise<boolean>;
    findTrialForUpdate(args: {
        readonly userId: string;
        readonly vertical: Vertical;
    }): Promise<TrialMachineRow | null>;
    markConverted(args: { readonly trialId: string }): Promise<void>;
    markExpired(args: {
        readonly trialId: string;
        readonly deadlinesVersion: number;
    }): Promise<void>;
    moveEndsAt(args: { readonly trialId: string; readonly endsAt: Date }): Promise<void>;
    /** T9 (HOS-2966): back to `TRIAL_ACTIVE` with a new `ends_at`; `started_at` is untouched. */
    reopen(args: { readonly trialId: string; readonly endsAt: Date }): Promise<void>;
    scheduleRecoveryCampaign(args: {
        readonly userId: string;
        readonly vertical: Vertical;
        readonly expiredAt: Date;
        readonly deadlinesVersion: number;
        readonly milestones: readonly Date[];
    }): Promise<void>;
    cancelCampaign(args: {
        readonly userId: string;
        readonly vertical: Vertical;
        readonly campaign: TrialCampaignKind;
        /** Defaults to `trial-converted` (T2/T5); T9 passes `trial-reopened`. */
        readonly reason?: TrialCampaignCancelReason;
    }): Promise<void>;
    findRedemption(args: {
        readonly redemptionKey: string;
    }): Promise<{ readonly userId: string; readonly vertical: Vertical } | null>;
    insertRedemption(args: {
        readonly userId: string;
        readonly vertical: Vertical;
        readonly redemptionKey: string;
        readonly appliedDays: number;
        readonly appliedAt: Date;
    }): Promise<{ readonly inserted: boolean }>;
    findTrialCeilingDays(args: {
        readonly vertical: Vertical;
        readonly deadlinesVersion: number;
    }): Promise<number>;
    /**
     * The reopens of one trial (HOS-2966), read from its `trial.reopened`
     * events. Their expired gaps are not granted days and do not count toward
     * the ceiling.
     */
    findTrialReopenGaps(args: { readonly trialId: string }): Promise<readonly TrialReopenGap[]>;
    recordAdminExtension(args: {
        readonly trialId: string;
        readonly userId: string;
        readonly vertical: Vertical;
        readonly actorId: string;
        readonly reason: string;
        readonly days: number;
        readonly previousEndsAt: Date;
        readonly endsAt: Date;
        readonly occurredAt: Date;
    }): Promise<void>;
    /** Writes the `trial.reopened` audit event of T9 (HOS-2966). */
    recordAdminReopen(args: {
        readonly trialId: string;
        readonly userId: string;
        readonly vertical: Vertical;
        readonly actorId: string;
        readonly reason: string;
        readonly days: number;
        readonly previousEndsAt: Date;
        readonly endsAt: Date;
        readonly occurredAt: Date;
    }): Promise<void>;
}

/**
 * Opens a transaction, takes the lock from `trialMachineLockKey` for this
 * `user + vertical`, runs `work`, commits before resolving, and returns.
 * If `work` throws, the transaction rolls back and rethrows the error.
 */
export interface TrialMachineUnitOfWork {
    runLocked<T>(
        args: { readonly userId: string; readonly vertical: Vertical },
        work: (tx: TrialMachineTransaction) => Promise<T>
    ): Promise<T>;
}

/** Unlocked scan of active trials with `ends_at <= now`. */
export interface TrialExpiryScanner {
    findDueTrials(args: {
        readonly now: Date;
        readonly limit: number;
    }): Promise<readonly { readonly userId: string; readonly vertical: Vertical }[]>;
}

/** Post-commit side effects for a successful trial transition. */
export interface TrialAfterCommit {
    emitCoverageChanged(event: CoverageChangedEvent): Promise<void>;
    invalidateUser(args: { readonly userId: string }): Promise<void>;
}

/** Independent outcomes of the two post-commit side effects. */
export interface TrialPostCommitNotices {
    readonly coverageNotice: 'EMITTED' | 'FAILED';
    readonly cacheInvalidation: 'DONE' | 'FAILED';
}

/** Validation failure without echoing the rejected input. */
export class InvalidTrialMachineInputError extends Error {
    readonly field:
        | 'userId'
        | 'vertical'
        | 'days'
        | 'reason'
        | 'actorId'
        | 'redemptionKey'
        | 'batchSize'
        | 'emailPseudonym';

    constructor(args: { readonly field: InvalidTrialMachineInputError['field'] }) {
        super(`${args.field} is invalid`);
        this.name = 'InvalidTrialMachineInputError';
        this.field = args.field;
    }
}
