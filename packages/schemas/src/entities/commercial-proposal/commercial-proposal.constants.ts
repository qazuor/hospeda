/**
 * @module entities/commercial-proposal/commercial-proposal.constants
 *
 * Closed vocabularies and bounds of commercial proposals (HOS-3250). They are
 * `as const` arrays and not TypeScript enums on purpose: they are not database
 * enums.
 */

/** Stored status of one version of a proposal. */
export const COMMERCIAL_PROPOSAL_VERSION_STATUSES = ['DRAFT', 'ISSUED'] as const;

/** Stored status of one version of a proposal. */
export type CommercialProposalVersionStatus = (typeof COMMERCIAL_PROPOSAL_VERSION_STATUSES)[number];

/** The customer's answer, as staff records it. */
export const COMMERCIAL_PROPOSAL_OUTCOMES = ['ACCEPTED', 'REJECTED'] as const;

/** The customer's answer, as staff records it. */
export type CommercialProposalOutcome = (typeof COMMERCIAL_PROPOSAL_OUTCOMES)[number];

/** Derived status shown to staff, listed in order of precedence (spec section 11). */
export const COMMERCIAL_PROPOSAL_STATUSES = [
    'CONVERTED',
    'ERASED',
    'DRAFT',
    'ACCEPTED',
    'REJECTED',
    'EXPIRED',
    'ISSUED'
] as const;

/** Derived status shown to staff. */
export type CommercialProposalStatus = (typeof COMMERCIAL_PROPOSAL_STATUSES)[number];

/** Billing cycle quoted by a proposal. */
export const COMMERCIAL_PROPOSAL_CYCLES = ['monthly', 'annual'] as const;

/** Billing cycle quoted by a proposal. */
export type CommercialProposalCycle = (typeof COMMERCIAL_PROPOSAL_CYCLES)[number];

/** Payment method quoted by a proposal. */
export const COMMERCIAL_PROPOSAL_PAYMENT_METHODS = ['CARD', 'MANUAL'] as const;

/** Payment method quoted by a proposal. */
export type CommercialProposalPaymentMethod = (typeof COMMERCIAL_PROPOSAL_PAYMENT_METHODS)[number];

/** Languages a proposal can be written in. */
export const COMMERCIAL_PROPOSAL_LOCALES = ['es', 'en', 'pt'] as const;

/** Language a proposal is written in. */
export type CommercialProposalLocale = (typeof COMMERCIAL_PROPOSAL_LOCALES)[number];

/**
 * Status of a proposal email. The first five are results of a send; `delivered`,
 * `opened` and `bounced` come from the delivery webhook and only show in the
 * send history.
 */
export const COMMERCIAL_PROPOSAL_SEND_STATUSES = [
    'sent',
    'failed',
    'suppressed',
    'skipped',
    'unknown',
    'delivered',
    'opened',
    'bounced'
] as const;

/** Status of a proposal email. */
export type CommercialProposalSendStatus = (typeof COMMERCIAL_PROPOSAL_SEND_STATUSES)[number];

/** Largest stored PDF, in bytes. */
export const PROPOSAL_PDF_MAX_BYTES = 5 * 1024 * 1024;

/** Months without activity after which a proposal's personal data is erased. */
export const PROPOSAL_RETENTION_MONTHS = 24;

/** Most lines (one per vertical) of a proposal. */
export const PROPOSAL_MAX_LINES = 5;

/** Most free text items of a proposal. */
export const PROPOSAL_MAX_ITEMS = 20;

/** Longest free text item, in characters. */
export const PROPOSAL_ITEM_MAX_LENGTH = 300;

/** Most complements of one line. */
export const PROPOSAL_MAX_COMPLEMENTS_PER_LINE = 20;

/** Longest note on the customer's answer, in characters. */
export const PROPOSAL_NOTE_MAX_LENGTH = 500;

/** Longest conditions text, in characters. */
export const PROPOSAL_CONDITIONS_MAX_LENGTH = 5000;

/** Shortest validity, in days. */
export const PROPOSAL_MIN_VALIDITY_DAYS = 1;

/** Longest validity, in days. */
export const PROPOSAL_MAX_VALIDITY_DAYS = 365;

/** Longest recipient name, in characters. */
export const PROPOSAL_RECIPIENT_NAME_MAX_LENGTH = 120;

/** Longest recipient email, in characters. */
export const PROPOSAL_RECIPIENT_EMAIL_MAX_LENGTH = 254;

/** Longest recipient company, in characters. */
export const PROPOSAL_RECIPIENT_COMPANY_MAX_LENGTH = 160;
