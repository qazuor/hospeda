import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import type { IntegrationEventDraft, IntegrationTranslator } from '../integration-translator.types';
import { factDate, factString } from './fact-values';
import type { IntegrationReadPort } from './integration-read-port';

/**
 * Translates a `trial` fact (HOS-2780 spec 7.3, 8.2; contract v1 events 3 to 5).
 *
 * - INSERT of a `TRIAL_ACTIVE` row with both clock ends → `trial.started`, at
 *   `started_at`. A row born consumed (no clock) emits nothing: no trial ran.
 * - `TRIAL_ACTIVE` → `TRIAL_EXPIRED` → `trial.ended` (`expired`), at `ends_at`, the
 *   instant the trial actually ended.
 * - `TRIAL_ACTIVE` → `TRIAL_CONVERTED` → `trial.ended` (`converted`), at the capture
 *   instant (the trial row stores no conversion time).
 * - An active trial whose `ends_at` moved later → `trial.extended`. A shortened
 *   trial emits nothing: the contract has no event for it.
 * - `TRIAL_EXPIRED` → `TRIAL_ACTIVE` (transition T9, an admin reopen; HOS-2983) →
 *   `trial.reopened`, keyed on the new `ends_at`.
 *
 * `trial.ended` is keyed per cycle (`trial.ended:<id>:<cycle ends_at>`), so the
 * second expiry of a reopened trial is not dropped as a duplicate of the first.
 *
 * A partner trial emits nothing, ever: the partner vertical has no trial (its
 * activation event is null; AC-13a). `subject.vertical` is the row's vertical.
 */
export const translateTrialFact: IntegrationTranslator<IntegrationReadPort> = async ({ fact }) => {
    const trialId = fact.rowId;
    const userId = factString({ row: fact.new, column: 'user_id' });
    const vertical = factString({ row: fact.new, column: 'vertical' });
    if (userId === null || vertical === null || vertical === VerticalEnum.PARTNER) return [];
    const subject = { userId, vertical: vertical as VerticalEnum };

    const status = factString({ row: fact.new, column: 'status' });
    const endsAt = factDate({ row: fact.new, column: 'ends_at' });

    if (fact.op === 'INSERT') {
        const startedAt = factDate({ row: fact.new, column: 'started_at' });
        if (status !== TrialStatusEnum.TRIAL_ACTIVE || startedAt === null || endsAt === null) {
            return [];
        }
        const draft: IntegrationEventDraft = {
            type: 'trial.started',
            occurredAt: startedAt,
            subject,
            naturalKey: `trial.started:${trialId}`,
            data: { trialId, startedAt: startedAt.toISOString(), endsAt: endsAt.toISOString() }
        };
        return [draft];
    }

    const previousStatus = factString({ row: fact.old, column: 'status' });
    const previousEndsAt = factDate({ row: fact.old, column: 'ends_at' });

    if (previousStatus === TrialStatusEnum.TRIAL_EXPIRED) {
        if (status !== TrialStatusEnum.TRIAL_ACTIVE || endsAt === null || previousEndsAt === null) {
            return [];
        }
        const reopened: IntegrationEventDraft = {
            type: 'trial.reopened',
            occurredAt: fact.capturedAt,
            subject,
            naturalKey: `trial.reopened:${trialId}:${endsAt.toISOString()}`,
            data: {
                trialId,
                endsAt: endsAt.toISOString(),
                previousEndsAt: previousEndsAt.toISOString()
            }
        };
        return [reopened];
    }

    if (previousStatus !== TrialStatusEnum.TRIAL_ACTIVE) return [];

    if (status === TrialStatusEnum.TRIAL_EXPIRED || status === TrialStatusEnum.TRIAL_CONVERTED) {
        const expired = status === TrialStatusEnum.TRIAL_EXPIRED;
        const endedAt = expired ? (endsAt ?? fact.capturedAt) : fact.capturedAt;
        const draft: IntegrationEventDraft = {
            type: 'trial.ended',
            occurredAt: endedAt,
            subject,
            naturalKey: `trial.ended:${trialId}:${(endsAt ?? previousEndsAt ?? fact.capturedAt).toISOString()}`,
            data: {
                trialId,
                outcome: expired ? 'expired' : 'converted',
                endedAt: endedAt.toISOString()
            }
        };
        return [draft];
    }

    if (
        status !== TrialStatusEnum.TRIAL_ACTIVE ||
        endsAt === null ||
        previousEndsAt === null ||
        endsAt.getTime() <= previousEndsAt.getTime()
    ) {
        return [];
    }
    const draft: IntegrationEventDraft = {
        type: 'trial.extended',
        occurredAt: fact.capturedAt,
        subject,
        naturalKey: `trial.extended:${trialId}:${endsAt.toISOString()}`,
        data: {
            trialId,
            endsAt: endsAt.toISOString(),
            previousEndsAt: previousEndsAt.toISOString()
        }
    };
    return [draft];
};
