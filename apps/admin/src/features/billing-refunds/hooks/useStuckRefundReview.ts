/**
 * @file useStuckRefundReview.ts
 * The review step both stuck-refund forms share (HOS-4608): a refund picked from the list is
 * already named; one typed by id is read first, and only a read that names it opens the confirm step.
 */

import type { TranslationKey } from '@repo/i18n';
import {
    type ReadStuckRefundRejection,
    type StuckRefund,
    StuckRefundParamsSchema,
    StuckRefundSchema
} from '@repo/schemas';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';

const READ_REJECTION_KEYS: Readonly<Record<ReadStuckRefundRejection, TranslationKey>> = {
    REFUND_NOT_FOUND: 'admin-billing.proposedRefunds.operateById.notFound',
    REFUND_NOT_STUCK: 'admin-billing.proposedRefunds.operateById.notStuck'
};

/** Why a refund typed by id cannot be reviewed, and whether reading it again can help. */
export interface StuckRefundReadFailure {
    readonly messageKey: TranslationKey;
    readonly canRetry: boolean;
}

/**
 * Builds the path that reads one stuck refund.
 *
 * @param input - The refund id
 * @returns The admin path
 */
export function buildStuckRefundPath({ refundId }: { readonly refundId: string }): string {
    return `/api/v1/admin/billing-refunds/stuck/${encodeURIComponent(refundId)}`;
}

/**
 * Tells an id that names no stuck refund, by the `reason` the API gives, from a read that failed.
 *
 * @param input - The error of the read
 * @returns The message, and whether to offer a retry
 */
export function describeStuckRefundReadError({
    error
}: {
    readonly error: unknown;
}): StuckRefundReadFailure {
    const payload = isApiError(error) ? error.body : null;
    const reason = (payload as { error?: { reason?: string } } | null)?.error?.reason;
    if (typeof reason === 'string' && Object.hasOwn(READ_REJECTION_KEYS, reason))
        return {
            messageKey: READ_REJECTION_KEYS[reason as ReadStuckRefundRejection],
            canRetry: false
        };
    return { messageKey: 'admin-billing.proposedRefunds.operateById.loadFailed', canRetry: true };
}

/** The review step of a stuck-refund form. */
export interface StuckRefundReview {
    /** The refund to confirm, named; `null` while there is nothing to confirm. */
    readonly refund: StuckRefund | null;
    readonly isReading: boolean;
    readonly error: StuckRefundReadFailure | null;
    /** Opens the confirm step, reading the refund first when its id was typed. */
    readonly open: () => void;
    /** Leaves the confirm step and forgets what was read. */
    readonly close: () => void;
}

/**
 * Drives the review step of a stuck-refund form. The confirm step exists only while `refund` is
 * set, so nothing can be confirmed without saying whose it is.
 *
 * @param input.byId - Whether the id is typed; then the refund is read from the API
 * @param input.refundId - The typed or picked id
 * @param input.picked - Without `byId`: the refund picked from the list
 * @returns The review step
 */
export function useStuckRefundReview({
    byId,
    refundId,
    picked
}: {
    readonly byId: boolean;
    readonly refundId: string;
    readonly picked: StuckRefund | undefined;
}): StuckRefundReview {
    const [isOpen, setIsOpen] = useState(false);
    const { mutate, reset, data, error, isPending } = useMutation({
        // The form shows the failure itself; the general notice would say «ya existe» for a 409.
        meta: { errorNotice: 'silent' },
        mutationFn: async (id: string): Promise<StuckRefund> => {
            const response = await fetchApi({
                path: buildStuckRefundPath({ refundId: id }),
                route: '/api/v1/admin/billing-refunds/stuck/:refundId',
                schema: StuckRefundSchema
            });
            return response.data;
        }
    });
    const known = byId ? data : picked;
    const isKnown = known !== undefined && known.refundId === refundId.toLowerCase();
    // The list refetching can drop the picked refund while the confirm step shows.
    useEffect(() => {
        if (!byId && !isKnown) setIsOpen(false);
    }, [byId, isKnown]);
    // What was read belongs to the id that was typed then.
    // biome-ignore lint/correctness/useExhaustiveDependencies: a new id is what starts over
    useEffect(() => {
        setIsOpen(false);
        reset();
    }, [refundId, reset]);

    return {
        refund: isOpen && isKnown ? known : null,
        isReading: isPending,
        error: error ? describeStuckRefundReadError({ error }) : null,
        open: () => {
            if (!StuckRefundParamsSchema.safeParse({ refundId }).success) return;
            setIsOpen(true);
            if (byId) mutate(refundId);
        },
        close: () => {
            setIsOpen(false);
            reset();
        }
    };
}
