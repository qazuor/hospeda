/**
 * Stores what Meta says it charges for, from webhook status callbacks (HOS-3020).
 *
 * Runs whether or not the assistant is enabled: the number can be charged for
 * messages sent outside our code. Only ids (hashed), categories and times are
 * kept; no phone number or text.
 *
 * @module whatsapp/spend/record-pricing
 */

import { createHash } from 'node:crypto';
import type { WhatsappMessagePricingModel } from '@repo/db';
import type { WhatsAppStatus } from '@repo/schemas';
import * as Sentry from '@sentry/node';
import { apiLogger } from '../../utils/logger';

/** Widths of the `category` and `pricing_type` columns. */
const MAX_VALUE_LENGTH = 32;

/** Persistence port. */
export type PricingRecorder = Pick<WhatsappMessagePricingModel, 'recordStatus'>;

/** Lowercase, `_`-separated and bounded: Meta writes both `-` and `_`. */
function normalize(value: string | null | undefined): string | null {
    if (!value) return null;
    return value.trim().toLowerCase().replaceAll('-', '_').slice(0, MAX_VALUE_LENGTH) || null;
}

/** Meta's unix-seconds timestamp as a Date (now when unreadable). */
function toDate(timestamp: string): Date {
    const seconds = Number(timestamp);
    return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
}

/**
 * Records one status callback. A callback with neither `pricing` nor a delivery
 * says nothing about money and is skipped.
 *
 * Never throws: the spend watch must not break the webhook. A storage failure is
 * logged and sent to Sentry, and that callback's pricing is lost.
 *
 * @param input.status - The parsed status.
 * @param input.pricing - Persistence port.
 */
export async function recordStatusPricing(input: {
    readonly status: WhatsAppStatus;
    readonly pricing: PricingRecorder;
}): Promise<void> {
    const { status } = input;
    const delivered = status.status === 'delivered' || status.status === 'read';
    if (!status.pricing && !delivered) return;

    const billable = status.pricing?.billable ?? null;
    const category = normalize(status.pricing?.category);
    const pricingType = normalize(status.pricing?.type);
    if (status.pricing && billable === null) {
        apiLogger.warn({
            message: 'WhatsApp status pricing arrived without `billable`',
            category,
            pricingType
        });
    }

    try {
        await input.pricing.recordStatus({
            wamidHash: createHash('sha256').update(status.id).digest('hex'),
            category,
            billable,
            pricingType,
            deliveredAt: delivered ? toDate(status.timestamp) : null
        });
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp pricing could not be stored',
            category,
            error: error instanceof Error ? error.message : String(error)
        });
        Sentry.captureException(error, { tags: { area: 'whatsapp-spend' } });
    }
}
