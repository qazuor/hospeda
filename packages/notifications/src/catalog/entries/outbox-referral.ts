/**
 * Catalog entries of the customer referral program outbox mails
 * (`createReferralRewardEarnedRenderers`, HOS-3061; `createReferralProgressRenderers`, HOS-3103).
 *
 * @module catalog/entries/outbox-referral
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const REFERRAL_ID = '00000000-0000-4000-8000-000000000301';

/** The referral reward and progress outbox mails. */
export const OUTBOX_REFERRAL_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'referral.reward-earned',
        name: 'Ganaste un mes gratis por recomendar',
        domain: 'billing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-applied',
                label: 'Mes gratis aplicado, con fecha de reanudación (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        rewardKind: 'COURTESY_MONTH',
                        months: 1,
                        refereeDisplayName: 'Mariana',
                        resumeOn: '2026-03-20'
                    }
                }
            },
            {
                id: 'es-trial',
                label: 'Prueba extendida (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        rewardKind: 'TRIAL_EXTENSION',
                        months: 1,
                        trialDays: 30,
                        refereeDisplayName: 'Mariana'
                    }
                }
            },
            {
                id: 'en-applied',
                locale: 'en',
                label: 'Mes gratis aplicado (inglés)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'en',
                        rewardKind: 'COURTESY_MONTH',
                        months: 1,
                        refereeDisplayName: 'Mariana',
                        resumeOn: '2026-03-20'
                    }
                }
            }
        ]
    }),
    defineOutboxEntry({
        template: 'referral.progress',
        name: 'Avance de una recomendación',
        domain: 'billing',
        audience: 'user',
        scenarios: [
            {
                id: 'es-signed-up',
                label: 'Tu recomendado se registró (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        kind: 'SIGNED_UP',
                        refereeDisplayName: 'Mariana'
                    }
                }
            },
            {
                id: 'es-first-payment',
                label: 'Tu recomendado hizo su primer pago (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        kind: 'FIRST_PAYMENT',
                        refereeDisplayName: 'Mariana',
                        holdDays: 30
                    }
                }
            },
            {
                id: 'es-cap-reached',
                label: 'Llegaste al tope del año (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        kind: 'CAP_REACHED',
                        refereeDisplayName: 'Mariana',
                        annualCapMonths: 6
                    }
                }
            },
            {
                id: 'es-month-banked',
                label: 'Mes gratis guardado, con el motivo (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        kind: 'MONTH_BANKED',
                        refereeDisplayName: 'Mariana',
                        months: 1,
                        bankReason: 'ANNUAL_PLAN'
                    }
                }
            },
            {
                id: 'pt-month-banked',
                locale: 'pt',
                label: 'Mes gratis guardado, con el motivo (portugués)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'pt',
                        kind: 'MONTH_BANKED',
                        refereeDisplayName: 'Mariana',
                        months: 1,
                        bankReason: 'SUBSCRIPTION_PAUSED'
                    }
                }
            },
            {
                id: 'en-first-payment',
                locale: 'en',
                label: 'Tu recomendado hizo su primer pago (inglés)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'en',
                        kind: 'FIRST_PAYMENT',
                        refereeDisplayName: 'Mariana',
                        holdDays: 30
                    }
                }
            },
            {
                id: 'pt-cap-reached',
                locale: 'pt',
                label: 'Llegaste al tope del año (portugués)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'pt',
                        kind: 'CAP_REACHED',
                        refereeDisplayName: 'Mariana',
                        annualCapMonths: 6
                    }
                }
            }
        ]
    })
];
