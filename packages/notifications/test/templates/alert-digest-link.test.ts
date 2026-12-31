import { describe, expect, it } from 'vitest';
import { buildAlertDigestLink } from '../../src/templates/alerts/constants.js';

describe('buildAlertDigestLink', () => {
    it.each([
        ['https://hospeda.test', 'alojamientos/x'],
        ['https://hospeda.test/', '/alojamientos/x'],
        ['https://hospeda.test///', '///alojamientos/x']
    ])('joins %s and %s with single slashes', (siteUrl, path) => {
        const link = buildAlertDigestLink({ siteUrl, locale: 'es', path });

        expect(link).toBe('https://hospeda.test/es/alojamientos/x');
    });

    it('keeps the slashes inside the path', () => {
        const link = buildAlertDigestLink({
            siteUrl: 'https://hospeda.test',
            locale: 'en',
            path: '/a/b/'
        });

        expect(link).toBe('https://hospeda.test/en/a/b/');
    });
});
