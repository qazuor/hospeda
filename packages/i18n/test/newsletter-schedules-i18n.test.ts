import { describe, expect, it } from 'vitest';
import es from '../src/locales/es/admin-pages.json';

describe('recurring newsletter schedules copy', () => {
    it('explains missing editions even when the locale is enabled', () => {
        const { excluded_one, excluded_other } = es.marketing.newsletter.schedules;
        for (const text of [excluded_one, excluded_other]) {
            expect(text).toContain('no hay una edición disponible en su idioma');
            expect(text).toContain('{{count}}');
        }
    });
});
