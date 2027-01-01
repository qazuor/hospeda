/**
 * Pure precedence of an agreement link token (AC-4.14).
 *
 * Resolve and the public authorize share this single order so the two endpoints can never
 * diverge on which row answers. It reads nothing: the caller gathers the facts and maps the
 * returned verdict to its HTTP response.
 */

/** Why a link row was revoked (`agreement_link.revoke_reason`). */
export type AgreementRevokeReason =
    | 'REGENERATED'
    | 'STAFF_REVOKED'
    | 'VERSION_CLOSED'
    | 'ACTIVATED';

/** The closed `cause` set a dead link answers with (AC-4.14, AC-4.3, AC-4.4). */
export type AgreementGoneCause = 'REPLACED' | 'REVOKED' | 'VERSION_CLOSED' | 'USED' | 'EXPIRED';

/** The `agreement_link` columns the precedence needs. */
export type AgreementLinkRow = {
    readonly revokedAt: Date | null;
    readonly revokeReason: AgreementRevokeReason | null;
    readonly expiresAt: Date;
    readonly consumedAt: Date | null;
};

/** The facts a caller gathers around one token (resolve and authorize both). */
export type AgreementLinkFacts = {
    readonly link: AgreementLinkRow | null;
    readonly versionStatus: string;
    readonly agreementStatus: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    /** Status of the live payer of THIS version, or null when there is none. */
    readonly livePayerStatus: string | null;
    readonly checkoutPending: boolean;
    /** MANUAL only: no payer was ever issued, so the offer waits for titles (AC-21.6). */
    readonly neverIssued?: boolean;
    /** MANUAL only: a title or a term problem would refuse the registration (AC-21.6). */
    readonly activationBlocked?: boolean;
};

/**
 * Rows 1 to 6 of AC-4.14, the dead ends. `null` means the link is not dead and the caller must
 * continue to {@link decideAgreementLinkState}.
 */
export type AgreementLinkDeadEnd =
    | { readonly kind: 'NOT_FOUND' }
    | { readonly kind: 'GONE'; readonly cause: AgreementGoneCause };

/** Rows 7 to 9 of AC-4.14 (CARD) and the single MANUAL row. */
export type AgreementLinkState =
    | 'AUTHORIZABLE'
    | 'CHECKOUT_PENDING'
    | 'BLOCKED'
    | 'MANUAL_PAYMENT_DUE'
    | { readonly gone: 'EXPIRED' };

/** Non-pending live payer states (row 4). `PAUSED` is unreachable in V1. */
const NON_PENDING_LIVE_PAYER_STATUSES = [
    'ACTIVE',
    'GRACE_PERIOD',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
] as const;

/** Closed, exhaustive `revoke_reason` -> `cause` map (AC-4.14 row 2). */
function revokeReasonToCause(reason: AgreementRevokeReason): AgreementGoneCause {
    switch (reason) {
        case 'REGENERATED':
            return 'REPLACED';
        case 'STAFF_REVOKED':
            return 'REVOKED';
        case 'VERSION_CLOSED':
            return 'VERSION_CLOSED';
        case 'ACTIVATED':
            return 'USED';
    }
}

/**
 * Evaluates the six dead-end rows of AC-4.14 in total order and stops at the first hit.
 *
 * @param input.facts - The gathered facts of one token.
 * @param input.now - The clock the caller is using (`expires_at <= now` is already expired).
 * @returns The first matching dead end, or `null` when the link is not dead.
 */
export function decideAgreementLinkDeadEnd(input: {
    readonly facts: AgreementLinkFacts;
    readonly now: Date;
}): AgreementLinkDeadEnd | null {
    const { facts, now } = input;

    // Row 1: unknown token_hash -> 404 NOT_FOUND.
    if (facts.link === null) {
        return { kind: 'NOT_FOUND' };
    }
    const link = facts.link;

    // Row 2: revoked_at IS NOT NULL -> 410, cause from revoke_reason.
    if (link.revokedAt !== null) {
        // A revoked link with no stored reason answers the neutral cause: inventing REGENERATED
        // ("we sent you a new link") would describe something that may not have happened.
        return {
            kind: 'GONE',
            cause: link.revokeReason === null ? 'REVOKED' : revokeReasonToCause(link.revokeReason)
        };
    }

    // Row 3: expires_at <= now -> 410 EXPIRED.
    if (link.expiresAt.getTime() <= now.getTime()) {
        return { kind: 'GONE', cause: 'EXPIRED' };
    }

    // Row 4: consumed link and a live payer of the version in a non-pending live state -> 410 USED.
    if (
        link.consumedAt !== null &&
        facts.livePayerStatus !== null &&
        (NON_PENDING_LIVE_PAYER_STATUSES as readonly string[]).includes(facts.livePayerStatus)
    ) {
        return { kind: 'GONE', cause: 'USED' };
    }

    // Row 5: the version or the agreement is not OFFERED -> 410 VERSION_CLOSED.
    if (facts.versionStatus !== 'OFFERED' || facts.agreementStatus !== 'OFFERED') {
        return { kind: 'GONE', cause: 'VERSION_CLOSED' };
    }

    // Row 6: consumed link and no live payer of the version -> 410 USED.
    if (link.consumedAt !== null && facts.livePayerStatus === null) {
        return { kind: 'GONE', cause: 'USED' };
    }

    return null;
}

/**
 * Evaluates rows 7 to 9 of AC-4.14 (CARD) or the single MANUAL row, on a link already known
 * not to be dead.
 *
 * @param input.facts - The gathered facts of one token.
 * @param input.blocked - Whether the authorize dry run refused (row 7).
 * @returns The state to answer, or `{ gone: 'EXPIRED' }` for a MANUAL version whose issued attempt
 *   lapsed. A waiting MANUAL offer is `BLOCKED`.
 */
export function decideAgreementLinkState(input: {
    readonly facts: AgreementLinkFacts;
    readonly blocked: boolean;
}): AgreementLinkState {
    const { facts, blocked } = input;

    if (facts.paymentMethod === 'MANUAL') {
        // The payment window is open only while the payer is PENDING_AUTHORIZATION (AC-12.10).
        if (facts.livePayerStatus === 'PENDING_AUTHORIZATION')
            return facts.activationBlocked ? 'BLOCKED' : 'MANUAL_PAYMENT_DUE';
        return facts.neverIssued ? 'BLOCKED' : { gone: 'EXPIRED' };
    }

    // Row 7: the authorize dry run refuses -> BLOCKED.
    if (blocked) {
        return 'BLOCKED';
    }

    // Row 8: the payer has a pending checkout -> CHECKOUT_PENDING.
    if (facts.checkoutPending) {
        return 'CHECKOUT_PENDING';
    }

    // Row 9: otherwise -> AUTHORIZABLE.
    return 'AUTHORIZABLE';
}
