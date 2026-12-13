import { trans } from '@repo/i18n';
import { describe, expect, it } from 'vitest';
import { resolveFirstEditionNoticeCopy } from '../../../src/services/newsletter/first-edition-notice-copy.js';

const TEXT_KEY = 'newsletter.firstEditionNotice.text';
const LINK_KEY = 'newsletter.firstEditionNotice.link';

describe('resolveFirstEditionNoticeCopy', () => {
    it.each(['es', 'en', 'pt'] as const)('returns the real %s strings', (locale) => {
        const result = resolveFirstEditionNoticeCopy({ locale });

        expect(result?.text).toBe(trans[locale][TEXT_KEY]);
        expect(result?.link).toBe(trans[locale][LINK_KEY]);
        expect(result?.text.length).toBeGreaterThan(0);
        expect(result?.link.length).toBeGreaterThan(0);
    });

    it('translates en and pt instead of reusing es', () => {
        const es = resolveFirstEditionNoticeCopy({ locale: 'es' });

        expect(resolveFirstEditionNoticeCopy({ locale: 'en' })?.text).not.toBe(es?.text);
        expect(resolveFirstEditionNoticeCopy({ locale: 'pt' })?.text).not.toBe(es?.text);
    });

    it('falls back to es for an unknown locale', () => {
        expect(resolveFirstEditionNoticeCopy({ locale: 'fr' })).toEqual(
            resolveFirstEditionNoticeCopy({ locale: 'es' })
        );
    });
});
