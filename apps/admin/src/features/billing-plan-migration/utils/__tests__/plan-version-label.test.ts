import { trans } from '@repo/i18n';
import { describe, expect, it } from 'vitest';
import { planVersionLabel } from '../plan-version-label';

/** Translator reading the REAL catalog. */
const t = (key: string, params?: Record<string, unknown>): string =>
    Object.entries(params ?? {}).reduce(
        (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
        trans.es[key] ?? ''
    );

describe('HOS-1616 O-3 the plan version label', () => {
    it('appends the derived ordinal to the plan name', () => {
        expect(planVersionLabel({ t, name: 'Succession plan', versionNumber: 2 })).toBe(
            'Succession plan · versión 2'
        );
    });

    it('gives two versions of the same plan different labels', () => {
        expect(planVersionLabel({ t, name: 'Succession plan', versionNumber: 1 })).not.toBe(
            planVersionLabel({ t, name: 'Succession plan', versionNumber: 2 })
        );
    });
});
