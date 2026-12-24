import { describe, expect, it } from 'vitest';
import { stripUrlToken } from '../../src/lib/strip-url-token.js';

describe('stripUrlToken (HOS-354)', () => {
    it.each([
        ['/es/alojamientos/a/preview/?t=SECRET', '/es/alojamientos/a/preview/'],
        ['/es/x/?t=SECRET&a=1', '/es/x/?a=1'],
        ['/es/x/?a=1&t=SECRET', '/es/x/?a=1'],
        ['/es/x/?a=1&t=SECRET&b=2#top', '/es/x/?a=1&b=2#top'],
        ['https://hospeda.test/es/x/?t=SECRET#top', 'https://hospeda.test/es/x/#top']
    ])('drops the token of %s', (url, expected) => {
        expect(stripUrlToken({ url })).toBe(expected);
    });

    it('leaves other parameters alone, also when their name ends in t', () => {
        const url = '/es/x/?sort=price&start=2';
        expect(stripUrlToken({ url })).toBe(url);
    });
});
