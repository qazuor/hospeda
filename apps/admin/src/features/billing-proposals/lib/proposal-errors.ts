import type { TranslationKey } from '@repo/i18n';
import { COMMERCIAL_PROPOSAL_REASONS, type CommercialProposalReason } from '@repo/schemas';
import { isApiError } from '@/lib/errors';

/** Exhaustive API reason to localized, actionable copy mapping. */
export const COMMERCIAL_PROPOSAL_ERROR_KEYS = {
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND]:
        'admin-commercial-proposals.errors.proposalNotFound',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_USER_NOT_FOUND]:
        'admin-commercial-proposals.errors.proposalUserNotFound',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DUPLICATE_VERTICAL]:
        'admin-commercial-proposals.errors.proposalDuplicateVertical',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_TEXT_NOT_PRINTABLE]:
        'admin-commercial-proposals.errors.proposalTextNotPrintable',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_PLAN_NOT_AVAILABLE]:
        'admin-commercial-proposals.errors.proposalPlanNotAvailable',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_KEY_NOT_ALLOWED]:
        'admin-commercial-proposals.errors.proposalKeyNotAllowed',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_COMPLEMENT_NOT_ALLOWED]:
        'admin-commercial-proposals.errors.proposalComplementNotAllowed',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_PDF_TOO_LARGE]:
        'admin-commercial-proposals.errors.proposalPdfTooLarge',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_DRAFT]:
        'admin-commercial-proposals.errors.proposalNoDraft',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_CHANGED]:
        'admin-commercial-proposals.errors.proposalDraftChanged',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_EXISTS]:
        'admin-commercial-proposals.errors.proposalDraftExists',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ISSUED]:
        'admin-commercial-proposals.errors.proposalNotIssued',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_EXPIRED]:
        'admin-commercial-proposals.errors.proposalExpired',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_LATEST_VERSION]:
        'admin-commercial-proposals.errors.proposalNotLatestVersion',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_SEND_KEY_CONFLICT]:
        'admin-commercial-proposals.errors.proposalSendKeyConflict',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_OUTCOME_ALREADY_SET]:
        'admin-commercial-proposals.errors.proposalOutcomeAlreadySet',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NO_OUTCOME]:
        'admin-commercial-proposals.errors.proposalNoOutcome',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ACCEPTED]:
        'admin-commercial-proposals.errors.proposalNotAccepted',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ALREADY_CONVERTED]:
        'admin-commercial-proposals.errors.proposalAlreadyConverted',
    [COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ERASED]:
        'admin-commercial-proposals.errors.proposalErased'
} as const satisfies Readonly<Record<CommercialProposalReason, TranslationKey>>;

/** The reason the API gave for a refusal, when there is one. */
function readReason({ error }: { readonly error: unknown }): unknown {
    if (!isApiError(error)) return undefined;
    const body = error.body as { error?: { reason?: unknown } } | null | undefined;
    return body?.error?.reason;
}

/** Whether the error says that what the screen shows, personal data included, no longer exists. */
export function isProposalGone({ error }: { readonly error: unknown }): boolean {
    return (
        (isApiError(error) && error.status === 404) ||
        readReason({ error }) === COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ERASED
    );
}

/** Resolves any proposal API failure to localized copy, never to the raw reason. */
export function getProposalErrorKey({ error }: { readonly error: unknown }): TranslationKey {
    const reason = readReason({ error });
    if (reason === 'DIRECT_EMAIL_SENDER_EMAIL_MISSING')
        return 'admin-commercial-proposals.errors.senderEmailMissing';
    if (reason === 'DIRECT_EMAIL_NOT_CONFIGURED')
        return 'admin-commercial-proposals.errors.emailNotConfigured';
    if (typeof reason !== 'string' || !(reason in COMMERCIAL_PROPOSAL_ERROR_KEYS)) {
        return 'admin-commercial-proposals.errors.generic';
    }
    return COMMERCIAL_PROPOSAL_ERROR_KEYS[reason as CommercialProposalReason];
}
