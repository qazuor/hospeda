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
 * @param input.status - The parsed status.
 * @param input.pricing - Persistence port.
 * @throws When storage fails.
 */
export async function recordStatusPricing(input: {
    readonly status: WhatsAppStatus;
    readonly pricing: PricingRecorder;
}): Promise<void> {
    const { status } = input;
    const delivered = status.status === 'delivered' || status.status === 'read';
    if (!status.pricing && !delivered) return;

    await input.pricing.recordStatus({
        wamidHash: createHash('sha256').update(status.id).digest('hex'),
        category: normalize(status.pricing?.category),
        billable: status.pricing?.billable ?? null,
        pricingType: normalize(status.pricing?.type),
        deliveredAt: delivered ? toDate(status.timestamp) : null
    });
}
