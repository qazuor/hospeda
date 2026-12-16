import type { EventPublic } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { eventsApi } from '@/lib/api/endpoints';
import type { SupportedLocale } from '@/lib/i18n';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { buildUrl } from '@/lib/urls';

/** Calendar years made available for discovery in the Argentine market. */
export function agendaYears({ now }: { readonly now: Date }) {
    const year = Number(
        new Intl.DateTimeFormat('en', {
            timeZone: MARKET_TIMEZONE,
            year: 'numeric'
        }).format(now)
    );
    return { years: [year, year + 1] as const };
}

/** Locale-independent path shared by links, canonical and sitemap. */
export function annualAgendaPath({ year }: { readonly year: number }): string {
    return `/eventos/agenda/${year}/`;
}

function isAgendaEvent({ event, year }: { readonly event: EventPublic; readonly year: number }) {
    const start = new Date(event.date.start);
    return Boolean(
        event.slug &&
            start.getUTCFullYear() === year &&
            event.location?.cityDestination?.path.split('/').includes('entre-rios')
    );
}

/** Read an entire calendar year, or stop at the first eligible event for discovery. */
export async function readAnnualAgenda({
    year,
    probe = false
}: {
    readonly year: number;
    readonly probe?: boolean;
}) {
    const events = new Map<string, EventPublic>();
    for (let page = 1; ; page += 1) {
        // Explicit bounds include past events in the year and preserve UTC month placeholders.
        const result = await eventsApi.list({
            page,
            pageSize: 100,
            sortBy: 'startDate',
            sortOrder: 'asc',
            startDateAfter: `${year}-01-01T00:00:00.000Z`,
            startDateBefore: `${year}-12-31T23:59:59.999Z`
        });
        if (!result.ok || result.degraded) return { ok: false as const };
        for (const event of result.data.items) {
            if (!isAgendaEvent({ event, year })) continue;
            if (probe) return { ok: true as const, events: [event] };
            events.set(event.slug, event);
        }
        if (page >= result.data.pagination.totalPages || !result.data.items.length) break;
    }
    return { ok: true as const, events: [...events.values()] };
}

/** Discover published agenda years without treating a failed read as an empty year. */
export async function discoverAgendaYears({ now }: { readonly now: Date }) {
    const { years } = agendaYears({ now });
    const results = await Promise.all(years.map((year) => readAnnualAgenda({ year, probe: true })));
    return {
        years: years.filter((_, index) => {
            const result = results[index];
            return result?.ok && result.events.length > 0;
        }),
        degraded: results.some((result) => !result.ok)
    };
}

type DatedEvent = { readonly date: { readonly start: string } };

/** Group valid starts chronologically and return all months tied for peak activity. */
export function groupAgendaByMonth<T extends DatedEvent>({
    events,
    year
}: {
    readonly events: readonly T[];
    readonly year: number;
}) {
    const buckets = new Map<number, T[]>();
    const sorted = events
        .map((event) => ({ event, start: new Date(event.date.start) }))
        .filter(({ start }) => start.getUTCFullYear() === year)
        .sort((a, b) => a.start.getTime() - b.start.getTime());
    for (const { event, start } of sorted) {
        const month = start.getUTCMonth();
        const bucket = buckets.get(month) ?? [];
        bucket.push(event);
        buckets.set(month, bucket);
    }
    const months = Array.from(buckets, ([month, events]) => ({ month, events }));
    const peakCount = Math.max(0, ...months.map(({ events }) => events.length));
    return {
        months,
        count: sorted.length,
        peakMonths: months
            .filter(({ events }) => events.length === peakCount)
            .map(({ month }) => month)
    };
}

/** Build detail hrefs and canonical ItemList entries in the same order as the visible agenda. */
export function buildAgendaEntries({
    events,
    locale,
    siteUrl
}: {
    readonly events: readonly { readonly slug: string; readonly name: string }[];
    readonly locale: SupportedLocale;
    readonly siteUrl: string;
}) {
    return {
        entries: events.map(({ slug, name }) => {
            const href = buildUrl({ locale, path: ENTITY_PUBLIC_PATHS.event(slug) });
            return { slug, href, name, url: buildCanonicalUrl({ path: href, siteUrl }) };
        })
    };
}
