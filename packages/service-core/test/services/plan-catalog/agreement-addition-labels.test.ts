/** HOS-3497 (D45): every catalog key can be named in the three languages. */
import { locales } from '@repo/i18n';
import { CATALOG_KEY_DEFINITIONS } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('a locale whose copy cannot be loaded (M3)', () => {
    const COPY = '@repo/i18n/locales/pt/billing.json';
    const input = {
        kind: 'FEATURE',
        key: 'venue_event_stats',
        vertical: 'venue',
        locale: 'pt'
    } as const;
    afterEach(() => {
        vi.doUnmock(COPY);
        vi.resetModules();
    });

    it('says the copy did not load instead of blaming the catalog, and tries again', async () => {
        vi.resetModules();
        vi.doMock(COPY, () => {
            throw new Error('disk failure');
        });
        const { resolveAdditionLabel: resolve } = await import(
            '../../../src/services/plan-catalog/agreement-addition-labels.js'
        );

        await expect(resolve(input)).rejects.toMatchObject({
            code: 'CONFIGURATION_ERROR',
            message: expect.stringContaining(
                'The "pt" billing copy of @repo/i18n could not be loaded'
            )
        });

        vi.doUnmock(COPY);
        await expect(resolve(input)).resolves.toBe('Estatísticas de cada evento');
    });

    it('still answers null for a key the loaded copy does not name', async () => {
        await expect(resolveAdditionLabel({ ...input, key: 'no_such_key' })).resolves.toBeNull();
    });
});
