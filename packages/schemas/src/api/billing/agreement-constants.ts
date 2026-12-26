/** Shortest possible CARD agreement cycles, used to keep grace below every real cycle. */
export const AGREEMENT_CYCLE_MIN_DAYS = { monthly: 28, annual: 365 } as const;

/** Billing cycles supported by commercial agreements. */
export type AgreementCycle = keyof typeof AGREEMENT_CYCLE_MIN_DAYS;
