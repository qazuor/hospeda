import { defineOutboxEntry } from '../define-entry.js';
import type { EmailCatalogEntry } from '../types.js';

type ResponseKind = 'adjustment-requested' | 'interest-recorded' | 'customer-withdrew';

function scenario(kind: ResponseKind, locale: 'es' | 'en' | 'pt') {
    return {
        id: locale,
        locale,
        label: locale,
        input: {
            payload: {
                agreementId: '00000000-0000-4000-8000-000000000211',
                versionId: '00000000-0000-4000-8000-000000000212',
                tradeName: 'Costa del Río',
                locale,
                ...(kind === 'adjustment-requested'
                    ? { message: 'Please add <one> more listing.' }
                    : {})
            }
        }
    };
}

/** Staff-only version response notices with fixtures for all supported locales. */
export const OUTBOX_AGREEMENT_RESPONSE_ENTRIES: readonly EmailCatalogEntry[] = [
    ...(['adjustment-requested', 'interest-recorded', 'customer-withdrew'] as const).map((kind) =>
        defineOutboxEntry({
            template: `billing.agreement-${kind}`,
            name: `Agreement ${kind}`,
            domain: 'billing',
            audience: 'staff',
            scenarios: [scenario(kind, 'es'), scenario(kind, 'en'), scenario(kind, 'pt')]
        })
    )
];
