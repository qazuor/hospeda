/**
 * @file partner-door-status.ts
 * @description What the Partner card of «Sumate como aliado» says about a listing
 * the visitor already owns, derived from the listing's real state.
 */

import type { StatusTone } from '@/components/account/ui';

/** A pill to show instead of «Ya lo tenés». */
export interface PartnerDoorStatus {
    /** i18n key of the pill label. */
    readonly labelKey: string;
    /** Kit status tone. */
    readonly tone: StatusTone;
}

/** Input of {@link resolvePartnerDoorStatus}. */
export interface PartnerDoorStatusInput {
    /** The caller's partner listing, or `null`. */
    readonly partner: { readonly revokedAt?: unknown } | null;
    /** Public presence as the API derives it, or `null` when not reported. */
    readonly presence: {
        readonly publicPage: 'visible' | 'hidden';
        readonly carousel: 'visible' | 'hidden';
        readonly moderated: boolean;
    } | null;
}

/**
 * Resolves the pill of the Partner card.
 *
 * @param input - See {@link PartnerDoorStatusInput}.
 * @returns `null` when «Ya lo tenés» is true (the listing is on the site, or
 * there is nothing to say), otherwise the pill to show.
 */
export function resolvePartnerDoorStatus({
    partner,
    presence
}: PartnerDoorStatusInput): PartnerDoorStatus | null {
    if (partner === null) return null;
    // `!= null`: an absent `revokedAt` may arrive as `undefined`.
    if (partner.revokedAt != null) {
        return { labelKey: 'account.partner.statusPill.revoked', tone: 'danger' };
    }
    if (presence === null) return null;
    if (presence.publicPage === 'visible' || presence.carousel === 'visible') return null;
    if (presence.moderated) {
        return { labelKey: 'account.partner.statusPill.hidden', tone: 'neutral' };
    }
    return { labelKey: 'account.partner.statusPill.pendingActivation', tone: 'warning' };
}
