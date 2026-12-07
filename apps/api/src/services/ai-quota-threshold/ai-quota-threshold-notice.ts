/**
 * Owner AI quota threshold email: enqueue side (HOS-2674 D-4b).
 *
 * Called from the chat finalizer after a counted turn. It counts the owner's
 * calls in the Argentina quota month, resolves the 80%/100% threshold with the
 * shared `resolveAiQuotaThreshold`, and enqueues ONE outbox row per
 * owner/vertical/threshold/limit/month. The unique `email_outbox_dedup_key_uidx`
 * absorbs concurrent finalizers, so no application lock is needed.
 *
 * @module services/ai-quota-threshold/ai-quota-threshold-notice
 */

import { getMonthlyCallCount } from '@repo/ai-core';
import type { EnqueueEmailInput, EnqueueEmailResult } from '@repo/db';
import { emailOutboxModel, UserModel } from '@repo/db';
import { NotificationType } from '@repo/notifications';
import type { AiFeature } from '@repo/schemas';
import { getLocalMonthWindow, resolveAiQuotaThreshold } from '@repo/utils';
import {
    AI_LIMIT_KEY_BY_FEATURE,
    assertCalendarMonthCountingWindow
} from '../../utils/listing-access/ai-quota-catalog.js';
import { apiLogger } from '../../utils/logger.js';
import { buildAiQuotaThresholdDedupKey } from './ai-quota-threshold-dedup.js';

/** Verticals whose owners get the threshold email. */
export type AiQuotaThresholdVertical = 'accommodation' | 'venue' | 'experience';

/** Typed outcome of {@link enqueueOwnerAiQuotaThresholdNotice}. */
export type AiQuotaThresholdNoticeStatus =
    | 'NONE'
    | 'ENQUEUED'
    | 'DUPLICATE'
    | 'NO_RECIPIENT'
    | 'FAILED';

/** Input of {@link enqueueOwnerAiQuotaThresholdNotice}. */
export interface EnqueueOwnerAiQuotaThresholdNoticeInput {
    /** The listing owner; the quota is theirs and so is the email. */
    readonly ownerId: string;
    /** The vertical of the listing that was just chatted on. */
    readonly vertical: AiQuotaThresholdVertical;
    /** The owner chat feature whose rows are counted (`chat`, `chat_venue`, `chat_experience`). */
    readonly feature: AiFeature;
    /** The owner's effective monthly limit (already resolved by the route). */
    readonly limit: number;
    /** Reference instant. */
    readonly now: Date;
}

/** Injectable collaborators; each defaults to its production implementation. */
export interface AiQuotaThresholdNoticePorts {
    /** Counted calls of the owner for `feature` in the quota month of `now`. */
    readonly count?: (input: {
        readonly ownerId: string;
        readonly feature: AiFeature;
        readonly now: Date;
    }) => Promise<number>;
    /** The owner's email, or `null` when there is none. */
    readonly recipient?: (input: { readonly ownerId: string }) => Promise<string | null>;
    /** Outbox insertion. */
    readonly enqueue?: (mail: EnqueueEmailInput) => Promise<EnqueueEmailResult>;
}

async function defaultCount(input: {
    readonly ownerId: string;
    readonly feature: AiFeature;
    readonly now: Date;
}): Promise<number> {
    // HOS-2783: the threshold notice counts the calendar month of its limit key.
    const limitKey = (AI_LIMIT_KEY_BY_FEATURE as Partial<Record<AiFeature, string>>)[input.feature];
    if (limitKey) assertCalendarMonthCountingWindow({ key: limitKey });
    return getMonthlyCallCount({
        userId: input.ownerId,
        features: [input.feature],
        now: input.now
    });
}

async function defaultRecipient(input: { readonly ownerId: string }): Promise<string | null> {
    // `deletedAt: null` is explicit: the base `findOne` does not filter soft-deleted rows,
    // and a removed account must not be emailed.
    const owner = await new UserModel().findOne({ id: input.ownerId, deletedAt: null });
    return owner?.email ?? null;
}

/**
 * Enqueues the threshold email when the owner's count has reached 80% or 100%.
 *
 * Never throws: a failure is logged and reported as `FAILED`, so the chat turn
 * that triggered it is unaffected (AC-6.8). A duplicate is the expected outcome
 * of every counted turn between two thresholds and is not an error.
 *
 * There is no domain write to pair the insert with, so it is a single atomic
 * statement (`ON CONFLICT DO NOTHING`) and needs no transaction.
 *
 * @param input - {@link EnqueueOwnerAiQuotaThresholdNoticeInput}
 * @param ports - Optional collaborators, for tests
 * @returns `{ status }`: `NONE` below 80% or for an unlimited limit, `ENQUEUED`,
 *   `DUPLICATE`, `NO_RECIPIENT` or `FAILED`
 */
export async function enqueueOwnerAiQuotaThresholdNotice(
    input: EnqueueOwnerAiQuotaThresholdNoticeInput,
    ports: AiQuotaThresholdNoticePorts = {}
): Promise<{ readonly status: AiQuotaThresholdNoticeStatus }> {
    const logContext = { ownerId: input.ownerId, vertical: input.vertical, limit: input.limit };
    try {
        const used = await (ports.count ?? defaultCount)({
            ownerId: input.ownerId,
            feature: input.feature,
            now: input.now
        });
        const { threshold } = resolveAiQuotaThreshold({ used, limit: input.limit });
        if (threshold === null) return { status: 'NONE' };

        const email = await (ports.recipient ?? defaultRecipient)({ ownerId: input.ownerId });
        if (!email) {
            apiLogger.warn(
                { ...logContext, threshold },
                'ai-quota-threshold: no recipient email (not enqueued)'
            );
            return { status: 'NO_RECIPIENT' };
        }

        const { monthLabel, nextMonthStart } = getLocalMonthWindow({ instant: input.now });
        const result = await (
            ports.enqueue ?? ((mail: EnqueueEmailInput) => emailOutboxModel.enqueue(mail))
        )({
            recipientUserId: input.ownerId,
            recipientEmail: email,
            template: NotificationType.AI_CHAT_QUOTA_THRESHOLD,
            payload: {
                vertical: input.vertical,
                threshold,
                used,
                limit: input.limit,
                resetsAt: nextMonthStart.toISOString(),
                monthLabel
            },
            dedupKey: buildAiQuotaThresholdDedupKey({
                ownerId: input.ownerId,
                vertical: input.vertical,
                threshold,
                limit: input.limit,
                monthLabel
            }),
            correlationId: null
        });
        if (!result.enqueued) {
            apiLogger.info({ ...logContext, threshold }, 'ai-quota-threshold: duplicate');
            return { status: 'DUPLICATE' };
        }
        apiLogger.info({ ...logContext, threshold, used }, 'ai-quota-threshold: enqueued');
        return { status: 'ENQUEUED' };
    } catch (error) {
        apiLogger.warn(
            { ...logContext, error: error instanceof Error ? error.message : String(error) },
            'ai-quota-threshold: failed'
        );
        return { status: 'FAILED' };
    }
}
