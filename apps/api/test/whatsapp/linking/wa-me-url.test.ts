import { describe, expect, it } from 'vitest';
import { resolveWaMeUrl } from '../../../src/whatsapp/linking/wa-me-url';

const CODE = 'HOS-K7PM-3QXD';

describe('resolveWaMeUrl', () => {
    it('builds the wa.me link from the digits of the display phone and the encoded code', () => {
        // Act
        const { url } = resolveWaMeUrl({ code: CODE, displayPhone: '+5493442000000' });

        // Assert
        expect(url).toBe('https://wa.me/5493442000000?text=HOS-K7PM-3QXD');
    });

    it('keeps only the digits of the number (no plus, spaces or dashes)', () => {
        // Act
        const { url } = resolveWaMeUrl({ code: CODE, displayPhone: '+54 9 3442-000000' });

        // Assert
        expect(url).toBe('https://wa.me/5493442000000?text=HOS-K7PM-3QXD');
    });

    it('percent-encodes the code', () => {
        // Act
        const { url } = resolveWaMeUrl({ code: 'a b&c', displayPhone: '+5493442000000' });

        // Assert
        expect(url).toBe('https://wa.me/5493442000000?text=a%20b%26c');
    });

    it('answers null when the display phone is not configured', () => {
        expect(resolveWaMeUrl({ code: CODE, displayPhone: undefined }).url).toBeNull();
    });

    it('answers null when the display phone has no digits', () => {
        expect(resolveWaMeUrl({ code: CODE, displayPhone: '+ -' }).url).toBeNull();
    });
});
