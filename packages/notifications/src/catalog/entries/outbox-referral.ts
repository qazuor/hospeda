/**
 * Catalog entries of the customer referral program outbox mails
 * (`createReferralRewardEarnedRenderers`, HOS-3061).
 *
 * @module catalog/entries/outbox-referral
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const REFERRAL_ID = '00000000-0000-4000-8000-000000000301';

/** The referral reward outbox mails. */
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
                id: 'es-banked',
                label: 'Mes gratis guardado (español)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'es',
                        rewardKind: 'BANKED_MONTH',
                        months: 1,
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
            },
            {
                id: 'pt-banked',
                locale: 'pt',
                label: 'Mes gratis guardado (portugués)',
                input: {
                    payload: {
                        referralId: REFERRAL_ID,
                        locale: 'pt',
                        rewardKind: 'BANKED_MONTH',
                        months: 1,
                        refereeDisplayName: 'Mariana'
                    }
                }
            }
        ]
    })
];
