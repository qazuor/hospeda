/** HOS-3497 (D45): every catalog key can be named in the three languages. */
import { locales } from '@repo/i18n';
import { CATALOG_KEY_DEFINITIONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveAdditionLabel } from '../../../src/services/plan-catalog/agreement-addition-labels.js';

describe('agreement addition labels', () => {
    it('names every catalog key in es, en and pt', async () => {
        for (const definition of CATALOG_KEY_DEFINITIONS) {
            const kind = definition.kind === 'entitlement' ? 'FEATURE' : 'LIMIT';
            for (const locale of locales) {
                const label = await resolveAdditionLabel({
                    kind,
                    key: definition.key,
                    vertical: 'venue',
                    locale
                });
                expect(label, `${locale} ${kind} ${definition.key}`).not.toBeNull();
                expect(label?.length ?? 0, `${locale} ${kind} ${definition.key}`).toBeGreaterThan(
                    0
                );
            }
        }
    });
});
