/**
 * Digest of an external calendar (HOS-4085). Every URL here is synthetic.
 */
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    assertNotOwnExport,
    buildGoogleFeedDigest,
    buildIcalFeedDigest,
    normalizeFeedUrl
} from '../../../src/services/calendar-sync/calendar-feed-digest.js';
import { hmacWithVaultKey } from '../../../src/utils/oauth-vault.js';

const VAULT_KEY = 'unit-test-vault-key-of-32-characters';
const vault = vi.hoisted(() => ({ key: undefined as string | undefined }));
vi.mock('../../../src/utils/env.js', () => ({
    env: {
        HOSPEDA_API_URL: 'https://api.example.test',
        get HOSPEDA_OAUTH_VAULT_MASTER_KEY() {
            return vault.key;
        }
    }
}));
vault.key = VAULT_KEY;

const { AIRBNB, OTHER } = OccupancySourceEnum;
const airbnb = (feedUrl: string): string => buildIcalFeedDigest({ provider: AIRBNB, feedUrl });
const FEED = 'https://calendars.example.test/calendar/ical/123.ics?s=AbC&locale=es';

afterEach(() => {
    vault.key = VAULT_KEY;
});

describe('normalizeFeedUrl', () => {
    it.each([
        [
            'the case of scheme and host',
            FEED.replace('https://calendars.example.test', 'HTTPS://Calendars.Example.TEST')
        ],
        ['the fragment', `${FEED}#today`],
        ['an empty fragment', `${FEED}#`],
        ['the spaces around a pasted URL', `  ${FEED}\n`]
    ])('ignores %s', (_what, feedUrl) => {
        expect(normalizeFeedUrl({ feedUrl })).toBe(FEED);
        expect(airbnb(feedUrl)).toBe(airbnb(FEED));
    });

    it.each([
        ['the case of the path', FEED.replace('ical', 'ICAL')],
        ['the case of the token', FEED.replace('AbC', 'abc')],
        ['an extra parameter', `${FEED}&guests=2`],
        ['the order of the parameters', FEED.replace('s=AbC&locale=es', 'locale=es&s=AbC')]
    ])('keeps %s', (_what, feedUrl) => {
        expect(normalizeFeedUrl({ feedUrl })).toBe(feedUrl);
        expect(airbnb(feedUrl)).not.toBe(airbnb(FEED));
    });

    it('fails on something that is not a URL without repeating it', () => {
        let error: Error | undefined;
        try {
            normalizeFeedUrl({ feedUrl: 'secret-token-not-a-url' });
        } catch (caught) {
            error = caught as Error;
        }
        expect(error?.message).toContain('not a valid URL');
        expect(error).not.toHaveProperty('input');
        expect(`${error?.message} ${JSON.stringify(error)}`).not.toContain('secret-token');
    });
});

describe('feed digests', () => {
    it('are 64 hexadecimal characters', () => {
        expect(airbnb(FEED)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('tell one provider from another', () => {
        expect(buildIcalFeedDigest({ provider: OTHER, feedUrl: FEED })).not.toBe(airbnb(FEED));
    });

    it('depend on the context and on the vault key', () => {
        const digest = (context: string): string => hmacWithVaultKey({ context, value: 'same' });
        const first = digest('hospeda:calendar-feed:v1');
        expect(digest('hospeda:calendar-feed:v1')).toBe(first);
        expect(digest('hospeda:calendar-feed:v2')).not.toBe(first);

        vault.key = 'another-vault-key-of-32-characters-x';
        expect(digest('hospeda:calendar-feed:v1')).not.toBe(first);
        vault.key = undefined;
        expect(() => digest('hospeda:calendar-feed:v1')).toThrow('not set');
    });

    it('identify a Google calendar by its real id, never by the primary alias', () => {
        const digest = buildGoogleFeedDigest({ calendarId: 'host@example.test' });
        expect(digest).toMatch(/^[0-9a-f]{64}$/);
        expect(buildGoogleFeedDigest({ calendarId: 'other@example.test' })).not.toBe(digest);
        expect(() => buildGoogleFeedDigest({ calendarId: 'primary' })).toThrow('alias');
    });
});

describe('assertNotOwnExport (AC-7.5)', () => {
    it.each([
        'https://api.example.test/api/v1/public/calendar-exports/abc.ics',
        'https://API.example.test:443/api/v1/public/calendar-exports/abc.ics?x=1#y',
        'https://api.example.test./api/v1/public/calendar-exports/abc.ics',
        'https://api.example.test/api/v1/public/calendar%2Dexports/abc.ics'
    ])('refuses %s', (feedUrl) => {
        expect(() => assertNotOwnExport({ feedUrl })).toThrowError(
            expect.objectContaining({ code: ServiceErrorCode.CALENDAR_SELF_IMPORT })
        );
    });

    it.each([
        FEED,
        'https://api.example.test/other/abc.ics',
        'https://calendars.example.test/api/v1/public/calendar-exports/abc.ics',
        'https://api.example.test/%E0%A4%A.ics'
    ])('accepts %s', (feedUrl) => {
        expect(() => assertNotOwnExport({ feedUrl })).not.toThrow();
    });
});
