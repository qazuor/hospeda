/**
 * @file account-repeat-tour-i18n.test.ts
 * @description HOS-3210: the account menu's «repeat tour» entry rendered Spanish in en and pt
 * because both locales carried the Spanish source text.
 */
import { describe, expect, it } from 'vitest';
import en from '../src/locales/en/account.json';
import es from '../src/locales/es/account.json';
import pt from '../src/locales/pt/account.json';

describe('account.nav repeat tour copy', () => {
    it.each([
        ['en', en],
        ['pt', pt]
    ] as const)('%s is translated, not the Spanish source', (_locale, bundle) => {
        // "Repetir tour" is valid Portuguese, so only the English title must differ.
        if (_locale === 'en') expect(bundle.nav.repeatTour).not.toBe(es.nav.repeatTour);
        expect(bundle.nav.repeatTourDesc).not.toBe(es.nav.repeatTourDesc);
        expect(bundle.nav.repeatTourDesc).not.toMatch(/Volvé/);
    });
});
