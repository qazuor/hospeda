/**
 * Catalog entry of the "you can activate your agreement" outbox mail (HOS-4547).
 *
 * @module catalog/entries/outbox-agreement-ready
 */

import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

const AGREEMENT_ID = '00000000-0000-4000-8000-000000000211';

/** The single readiness mail of an offered agreement. */
export const OUTBOX_AGREEMENT_READY_ENTRIES: readonly EmailCatalogEntry[] = [
    defineOutboxEntry({
        template: 'billing.agreement-ready',
        name: 'Ya se puede activar el acuerdo',
        domain: 'billing',
        audience: 'user',
        scenarios: [
            {
                id: 'es',
                label: 'Listo para activar (español)',
                input: {
                    payload: {
                        agreementId: AGREEMENT_ID,
                        versionId: AGREEMENT_ID,
                        tradeName: 'Costa del Río',
                        locale: 'es',
                        accountUnclaimed: false
                    }
                }
            },
            {
                id: 'en',
                locale: 'en',
                label: 'Listo para activar (inglés)',
                input: {
                    payload: {
                        agreementId: AGREEMENT_ID,
                        versionId: AGREEMENT_ID,
                        tradeName: 'Costa del Río',
                        locale: 'en',
                        accountUnclaimed: false
                    }
                }
            },
            {
                id: 'pt',
                locale: 'pt',
                label: 'Listo para activar (portugués, cuenta sin reclamar)',
                input: {
                    payload: {
                        agreementId: AGREEMENT_ID,
                        versionId: AGREEMENT_ID,
                        tradeName: 'Costa del Río',
                        locale: 'pt',
                        accountUnclaimed: true
                    }
                }
            }
        ]
    })
];
