import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventsApi } from '@/lib/api/endpoints';
import {
    agendaYears,
    buildAgendaEntries,
    discoverAgendaYears,
    groupAgendaByMonth,
    readAnnualAgenda
} from '@/lib/events/annual-agenda';
import { createTranslations } from '@/lib/i18n';

vi.mock('@/lib/api/endpoints', () => ({ eventsApi: { list: vi.fn() } }));

const list = vi.mocked(eventsApi.list);
const event = (slug: string, start: string, path = '/argentina/litoral/entre-rios/colon') => ({
    slug,
    name: slug,
    date: { start },
    location: { cityDestination: { path } }
});
const page = (items: readonly ReturnType<typeof event>[], totalPages = 1) => ({
    ok: true,
    data: { items, pagination: { totalPages } }
});

afterEach(() => list.mockReset());

describe('annual agenda', () => {
    it('groups by start month in chronological order, returning all tied peak months', () => {
        const first = event('first', '2027-01-01T00:00:00Z');
        const second = event('second', '2027-01-20T00:00:00Z');
        const third = event('third', '2027-08-01T00:00:00Z');
        const fourth = event('fourth', '2027-08-20T00:00:00Z');
        const events = [
            fourth,
            second,
            event('invalid', ''),
            third,
            first,
            event('old', '2026-12-31')
        ];

        const result = groupAgendaByMonth({ events, year: 2027 });

        expect(result).toEqual({
            count: 4,
            peakMonths: [0, 7],
            months: [
                { month: 0, events: [first, second] },
                { month: 7, events: [third, fourth] }
            ]
        });
    });

    it('uses canonical localized URLs in the same order for HTML and ItemList JSON-LD', () => {
        const events = [event('fiesta', '2027-01-01'), event('carnaval', '2027-02-01')];
        const source = readFileSync(
            new URL('../../../src/pages/[lang]/eventos/agenda/[year].astro', import.meta.url),
            'utf8'
        );

        const { entries } = buildAgendaEntries({
            events,
            locale: 'pt',
            siteUrl: 'https://hospeda.test/'
        });

        expect(entries.map(({ name, url, href }) => ({ name, url, href }))).toEqual([
            {
                name: 'fiesta',
                url: 'https://hospeda.test/pt/eventos/fiesta/',
                href: '/pt/eventos/fiesta/'
            },
            {
                name: 'carnaval',
                url: 'https://hospeda.test/pt/eventos/carnaval/',
                href: '/pt/eventos/carnaval/'
            }
        ]);
        expect(source).toMatch(/<ItemListJsonLd\s+slot="head"[^>]+items=\{entries\}/);
        expect(source).toContain('<Breadcrumbs');
    });

    it('reads all API pages with explicit year bounds, filtering geography and duplicate slugs', async () => {
        const local = event('local', '2027-01-01T00:00:00Z');
        const last = event('last', '2027-12-31T23:59:59.999Z');
        list.mockResolvedValueOnce(
            page([local, event('away', '2027-02-13', '/argentina/santa-fe')], 2)
        );
        list.mockResolvedValueOnce(page([local, last], 2));

        const result = await readAnnualAgenda({ year: 2027 });

        expect(result).toEqual({ ok: true, events: [local, last] });
        expect(list).toHaveBeenLastCalledWith(
            expect.objectContaining({
                page: 2,
                startDateAfter: '2027-01-01T00:00:00.000Z',
                startDateBefore: '2027-12-31T23:59:59.999Z'
            })
        );
    });

    it('publishes only populated agenda years, following Argentine New Year', async () => {
        const now = new Date('2027-01-01T02:59:59Z');
        list.mockResolvedValueOnce(page([])).mockResolvedValueOnce(
            page([event('next', '2027-02-01')])
        );

        const result = await discoverAgendaYears({ now });

        expect(agendaYears({ now }).years).toEqual([2026, 2027]);
        expect(result).toEqual({ years: [2027], degraded: false });
    });

    it('does not treat an incomplete agenda read as a successful empty year', async () => {
        list.mockResolvedValueOnce({ ...page([]), degraded: true });

        const result = await readAnnualAgenda({ year: 2027 });

        expect(result).toEqual({ ok: false });
    });

    it.each([
        ['es', '1 evento publicado', '2 eventos publicados', 'Dónde alojarse cerca de Carnaval'],
        ['en', '1 published event.', '2 published events.', 'Where to stay near Carnaval'],
        ['pt', '1 evento publicado', '2 eventos publicados', 'Onde se hospedar perto de Carnaval']
    ] as const)('interpolates singular, plural and event name in %s', (locale, one, many, heading) => {
        const { t, tPlural } = createTranslations(locale);

        expect(tPlural('events.annualAgenda.summary', 1, { year: 2027 })).toContain(one);
        expect(tPlural('events.annualAgenda.summary', 2, { year: 2027 })).toContain(many);
        expect(t('events.nearbyStays.title', undefined, { event: 'Carnaval' })).toBe(heading);
    });
});
