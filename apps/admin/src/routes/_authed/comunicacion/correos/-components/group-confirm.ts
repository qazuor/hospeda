/**
 * @file group-confirm.ts
 * @description Rules of the confirmation of a direct email to a group (HOS-3832): the count that
 * has to be typed, how long the send takes and what each refusal says.
 */

import type { TranslationKey } from '@repo/i18n';
import {
    DIRECT_EMAIL_AUDIENCE_CHANGED_REASON,
    DIRECT_EMAIL_GROUP_MAX_RECIPIENTS,
    DIRECT_EMAIL_GROUP_RATE_LIMIT,
    DirectEmailAudienceChangedDetailsSchema
} from '@repo/schemas';
import { getDirectEmailErrorKey } from '@/hooks/direct-email/direct-email-errors';
import { isApiError, readApiRefusal } from '@/lib/errors';

/** Refusals about the group itself: the preview on screen is not the current one. */
const STALE_PREVIEW_REASONS: ReadonlySet<string | null | undefined> = new Set([
    DIRECT_EMAIL_AUDIENCE_CHANGED_REASON,
    'DIRECT_EMAIL_GROUP_EMPTY',
    'DIRECT_EMAIL_GROUP_TOO_LARGE'
]);

/** What went wrong with a confirmation, and what the dialog does about it. */
export interface GroupSendFailure {
    readonly messageKey: TranslationKey;
    /** The group is not the one on screen: count it again and ask for the number again. */
    readonly isPreviewStale: boolean;
    /** Only when the people changed; `count` is the new one, if the API sent it. */
    readonly change?: { readonly count: number | undefined };
}

/**
 * A count with the thousands dot of Argentina, for 4 digits too.
 *
 * @param input.count - A whole number.
 */
export function formatCount({ count }: { readonly count: number }): string {
    return String(count).replace(/\B(?=(\d{3})+$)/g, '.');
}

/**
 * Whether the typed text is exactly the count, as `1200` or `1.200`. Anything else that a number
 * parser would forgive (`143,0`, `0143`, `1 43`) is not a confirmation.
 *
 * @param input.typed - What the admin wrote.
 * @param input.count - People of the preview on screen.
 */
export function isTypedCount({
    typed,
    count
}: {
    readonly typed: string;
    readonly count: number;
}): boolean {
    const text = typed.trim();
    return text === String(count) || text === formatCount({ count });
}

/**
 * Whether one send can reach this many people.
 *
 * @param input.count - People of the preview.
 */
export function isSendableCount({ count }: { readonly count: number }): boolean {
    return count > 0 && count <= DIRECT_EMAIL_GROUP_MAX_RECIPIENTS;
}

/**
 * Minutes the whole send takes.
 *
 * @param input.count - People of the preview.
 */
export function estimateMinutes({ count }: { readonly count: number }): number {
    return Math.ceil(count / DIRECT_EMAIL_GROUP_RATE_LIMIT);
}

/** The API answered that it did nothing. Any other failure may have created the send. */
function wasRefused(error: unknown): boolean {
    if (!isApiError(error)) return false;
    if (readApiRefusal(error)?.reason === 'ADMIN_AUDIT_UNAVAILABLE') return true;
    return error.status >= 400 && error.status < 500 && error.status !== 408;
}

/**
 * Reads a failed confirmation. A failure that nobody can interpret is told as uncertain, never
 * as "nothing was sent".
 *
 * @param input.error - Anything thrown by the send.
 */
export function readGroupSendFailure({ error }: { readonly error: unknown }): GroupSendFailure {
    const refusal = readApiRefusal(error);
    const isPreviewStale = STALE_PREVIEW_REASONS.has(refusal?.reason);
    if (refusal?.reason === DIRECT_EMAIL_AUDIENCE_CHANGED_REASON) {
        const details = DirectEmailAudienceChangedDetailsSchema.safeParse(refusal.details);
        return {
            messageKey: 'admin-direct-email.errors.groupChanged',
            isPreviewStale,
            change: { count: details.data?.recipientCount }
        };
    }
    const knownKey = getDirectEmailErrorKey({ error });
    if (knownKey !== 'admin-direct-email.errors.generic') {
        return { messageKey: knownKey, isPreviewStale };
    }
    if (!wasRefused(error)) {
        return { messageKey: 'admin-direct-email.errors.groupUncertain', isPreviewStale };
    }
    return {
        messageKey:
            refusal?.status === 429
                ? 'admin-direct-email.errors.tooManyAttempts'
                : 'admin-direct-email.errors.groupRefused',
        isPreviewStale
    };
}
