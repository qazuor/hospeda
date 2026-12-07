/**
 * Dedup key of the owner AI quota threshold email (HOS-2674 D-4b).
 *
 * @module services/ai-quota-threshold/ai-quota-threshold-dedup
 */

import { buildEmailDedupKey, buildScheduleOccurrence } from '@repo/db';
import { NotificationType } from '@repo/notifications';

/** Input of {@link buildAiQuotaThresholdDedupKey}. */
export interface BuildAiQuotaThresholdDedupKeyInput {
    /** The listing owner: the recipient reference. */
    readonly ownerId: string;
    /** The listing vertical the quota belongs to (one email per vertical). */
    readonly vertical: string;
    /** The threshold the count reached. */
    readonly threshold: 80 | 100;
    /** The owner's effective limit at the moment of the check (OQ-3). */
    readonly limit: number;
    /** `YYYY-MM-DD` first day of the Argentina quota month (`getLocalMonthWindow().monthLabel`). */
    readonly monthLabel: string;
}

/**
 * Builds the outbox dedup key of one threshold email.
 *
 * One email per owner, vertical, threshold, limit and Argentina month. The limit
 * is part of the key on purpose (owner decision OQ-3): when the limit changes
 * mid-month both thresholds re-arm for the new limit, while the keys already
 * emailed at the old limit keep absorbing repeats.
 *
 * `subjectKind` is `aiquota` because `buildScheduleOccurrence` forbids `:`
 * inside it; the milestone `<threshold>-<limit>` has no separator problem.
 *
 * @param input - {@link BuildAiQuotaThresholdDedupKeyInput}
 * @returns The dedup key
 * @throws EmailOutboxKeyError when a part is empty or malformed
 *
 * @example
 * ```ts
 * buildAiQuotaThresholdDedupKey({
 *   ownerId: 'u1', vertical: 'venue', threshold: 80, limit: 50, monthLabel: '2026-11-01'
 * });
 * // "u1|ai_chat_quota_threshold|aiquota:venue:80-50:2026-11-01"
 * ```
 */
export function buildAiQuotaThresholdDedupKey(input: BuildAiQuotaThresholdDedupKeyInput): string {
    return buildEmailDedupKey({
        recipient: input.ownerId,
        template: NotificationType.AI_CHAT_QUOTA_THRESHOLD,
        occurrence: buildScheduleOccurrence({
            subjectKind: 'aiquota',
            subjectId: input.vertical,
            milestone: `${input.threshold}-${input.limit}`,
            targetDate: input.monthLabel
        })
    });
}
