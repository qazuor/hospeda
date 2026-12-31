/**
 * @file tel-href.ts
 * @description `tel:` href builder, kept apart from the channel builders so the
 * client-side contact bar does not pull the phone-formatting metadata they use.
 */

/** Normalizes a free-text phone into a `tel:` href (digits and `+` only). */
export const toTelHref = (phone: string): string => `tel:${phone.replace(/[^\d+]/g, '')}`;
