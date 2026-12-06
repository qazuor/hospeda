/**
 * Which contact channels a listing actually publishes (HOS-2187).
 *
 * The public beacon refuses a tap on a channel the listing does not offer, so a
 * script cannot inflate "WhatsApp taps" of an experience that has no WhatsApp.
 * The check reads `contact_info`, the same source the detail pages render from.
 *
 * @module services/entityInteraction/entityInteraction.channels
 */

import { type EntityInteractionKind, EntityInteractionKindEnum } from '@repo/schemas';

/** `contact_info` keys that hold a dialable number. */
const PHONE_KEYS = ['mobilePhone', 'workPhone', 'homePhone', 'phone', 'landlinePhone'] as const;

/** `contact_info` keys that hold the website. */
const WEBSITE_KEYS = ['website'] as const;

/** `contact_info` keys that hold the WhatsApp number. */
const WHATSAPP_KEYS = ['whatsapp'] as const;

const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

const anyKey = (info: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean =>
    keys.some((key) => hasText(info[key]));

/**
 * Whether the listing publishes the channel an interaction kind refers to.
 *
 * Only the three channels HOS-2187 opens to accommodations and experiences are
 * decided here; any other kind answers `true` (the per-vertical kind allow-list
 * of the schema is what bounds those).
 *
 * @param input.kind - Interaction kind.
 * @param input.contactInfo - The listing's `contact_info`, or nullish.
 * @returns `true` when the channel is offered.
 */
export function listingOffersChannel(input: {
    readonly kind: EntityInteractionKind;
    readonly contactInfo: Readonly<Record<string, unknown>> | null | undefined;
}): boolean {
    const info = input.contactInfo ?? {};
    switch (input.kind) {
        case EntityInteractionKindEnum.PHONE_CLICK:
            return anyKey(info, PHONE_KEYS);
        case EntityInteractionKindEnum.WEBSITE_CLICK:
            return anyKey(info, WEBSITE_KEYS);
        case EntityInteractionKindEnum.WHATSAPP_CLICK:
            return anyKey(info, WHATSAPP_KEYS);
        default:
            return true;
    }
}
