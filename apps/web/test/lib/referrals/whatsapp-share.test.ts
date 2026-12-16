/**
 * @file whatsapp-share.test.ts
 * @description The `wa.me` share URL of the referrals page (HOS-3102): one
 * encoded `text` value, whatever the message or the link contain.
 */

import { describe, expect, it } from 'vitest';
import { buildWhatsAppShareUrl } from '../../../src/lib/referrals/whatsapp-share';

describe('buildWhatsAppShareUrl (HOS-3102)', () => {
    it('joins message and link with one space and encodes them as the text parameter', () => {
        const url = buildWhatsAppShareUrl({
            message: 'Te invito a Hospeda:',
            link: 'https://hospeda.com.ar/r/AB3K9X2Q/'
        });

        expect(url).toBe(
            `https://wa.me/?text=${encodeURIComponent('Te invito a Hospeda: https://hospeda.com.ar/r/AB3K9X2Q/')}`
        );
    });

    it('keeps reserved characters from ending the parameter or opening another', () => {
        const url = buildWhatsAppShareUrl({
            message: 'Tom & Jerry? #1 ¡Sí!',
            link: 'https://hospeda.com.ar/r/X/?a=1&b=2'
        });

        const parsed = new URL(url);
        expect([...parsed.searchParams.keys()]).toEqual(['text']);
        expect(parsed.hash).toBe('');
        expect(parsed.searchParams.get('text')).toBe(
            'Tom & Jerry? #1 ¡Sí! https://hospeda.com.ar/r/X/?a=1&b=2'
        );
    });
});
