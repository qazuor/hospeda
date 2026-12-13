import { expect, it } from 'vitest';
import { translateApiError } from '../src/api-errors';
import en from '../src/locales/en/common.json';
import es from '../src/locales/es/common.json';
import pt from '../src/locales/pt/common.json';

const reasons = [
    'SEND_MODE_NOT_AVAILABLE',
    'SCHEDULE_ENDED',
    'SCHEDULE_NOT_ACTIVE',
    'SCHEDULE_NOT_PAUSED',
    'SCHEDULE_RUN_IN_FLIGHT',
    'SIMULATION_LOCALE_NOT_GENERATED'
];

it.each(reasons)('translates %s directly in every supported locale', (reason) => {
    const catalogs = { en, es, pt };
    for (const locale of ['en', 'es', 'pt'] as const) {
        const messages: Readonly<Record<string, string>> = catalogs[locale].apiError;
        const message = messages[reason];
        expect(message, locale).toMatch(/\S/);
        const error = { code: 'VALIDATION_ERROR', reason };
        expect(translateApiError({ error, locale })).toBe(message);
    }
});
