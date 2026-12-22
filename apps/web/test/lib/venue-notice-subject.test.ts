/**
 * @file venue-notice-subject.test.ts
 * @description HOS-3196: the unsubscribe pages talk about the event of a reminder token and keep
 * the generic wording for any other kind.
 */
import { describe, expect, it, vi } from 'vitest';
import {
    buildVenueNoticeSubject,
    buildVenueNoticeSubjectQuery,
    fetchVenueNoticeSubject,
    GENERIC_VENUE_NOTICE_SUBJECT,
    readVenueNoticeSubjectFromQuery
} from '@/lib/venue-notice-subject';

function stubFetch(response: Response | Error) {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
        if (response instanceof Error) throw response;
        return response;
    }) as typeof fetch;
    return () => {
        globalThis.fetch = original;
    };
}

describe('buildVenueNoticeSubject', () => {
    it('is an event subject for a reminder token, trimming the name', () => {
        expect(
            buildVenueNoticeSubject({ kind: 'venue_event', eventTitle: '  Noche de jazz ' })
        ).toEqual({
            isEvent: true,
            eventTitle: 'Noche de jazz'
        });
    });

    it('is an event subject without a name when the title is unknown', () => {
        expect(buildVenueNoticeSubject({ kind: 'venue_event', eventTitle: null })).toEqual({
            isEvent: true,
            eventTitle: null
        });
    });

    it.each(['venue_follow', 'other', '', null, undefined])('is generic for kind %s', (kind) => {
        expect(buildVenueNoticeSubject({ kind, eventTitle: 'Ignored' })).toBe(
            GENERIC_VENUE_NOTICE_SUBJECT
        );
    });

    it('bounds a very long name', () => {
        const subject = buildVenueNoticeSubject({
            kind: 'venue_event',
            eventTitle: 'x'.repeat(500)
        });

        expect(subject.eventTitle?.length).toBe(120);
    });
});

describe('subject query', () => {
    it('carries only the closed kind to the confirmation page', () => {
        const query = buildVenueNoticeSubjectQuery({ kind: 'venue_event' });

        expect(query).toBe('?kind=venue_event');
        expect(
            readVenueNoticeSubjectFromQuery({ searchParams: new URLSearchParams(query) })
        ).toEqual({
            isEvent: true,
            eventTitle: null
        });
    });

    it('never renders a title injected through the query string', () => {
        const searchParams = new URLSearchParams({
            kind: 'venue_event',
            event: 'Call +54 11 5555-0000 to claim your prize'
        });

        expect(readVenueNoticeSubjectFromQuery({ searchParams }).eventTitle).toBeNull();
    });

    it('adds nothing for a follow, and an empty or forged kind reads as generic', () => {
        expect(buildVenueNoticeSubjectQuery({ kind: 'venue_follow' })).toBe('');
        expect(readVenueNoticeSubjectFromQuery({ searchParams: new URLSearchParams('') })).toBe(
            GENERIC_VENUE_NOTICE_SUBJECT
        );
        expect(
            readVenueNoticeSubjectFromQuery({ searchParams: new URLSearchParams('kind=<b>x</b>') })
        ).toBe(GENERIC_VENUE_NOTICE_SUBJECT);
    });
});

describe('fetchVenueNoticeSubject', () => {
    it('reads the event title the API answers', async () => {
        const restore = stubFetch(
            new Response(
                JSON.stringify({
                    success: true,
                    data: { kind: 'venue_event', eventTitle: 'Noche de jazz' }
                })
            )
        );
        try {
            await expect(
                fetchVenueNoticeSubject({ token: 't', apiUrl: 'http://api.test' })
            ).resolves.toEqual({ isEvent: true, eventTitle: 'Noche de jazz' });
        } finally {
            restore();
        }
    });

    it('falls back to the generic subject on a refused token or a network failure', async () => {
        let restore = stubFetch(new Response('{}', { status: 401 }));
        try {
            await expect(
                fetchVenueNoticeSubject({ token: 't', apiUrl: 'http://api.test' })
            ).resolves.toBe(GENERIC_VENUE_NOTICE_SUBJECT);
        } finally {
            restore();
        }
        restore = stubFetch(new Error('down'));
        try {
            await expect(
                fetchVenueNoticeSubject({ token: 't', apiUrl: 'http://api.test' })
            ).resolves.toBe(GENERIC_VENUE_NOTICE_SUBJECT);
        } finally {
            restore();
        }
    });

    it('does not call the API without a token', async () => {
        const spy = vi.fn();
        const original = globalThis.fetch;
        globalThis.fetch = spy as unknown as typeof fetch;
        try {
            await expect(fetchVenueNoticeSubject({ token: '' })).resolves.toBe(
                GENERIC_VENUE_NOTICE_SUBJECT
            );
            expect(spy).not.toHaveBeenCalled();
        } finally {
            globalThis.fetch = original;
        }
    });
});
