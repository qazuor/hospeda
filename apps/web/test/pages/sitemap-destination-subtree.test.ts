/**
 * HOS-3154 cross regression: a province (and a department) lists its whole
 * subtree's accommodations and events, so its detail page and its
 * `/alojamientos/` and `/eventos/` listings are indexable on descendant content
 * alone. The sitemap must list exactly those pages, from the catalog it already
 * reads (no request per destination). Country and region keep their own counts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as child } from '../../src/pages/sitemap-[kind].xml';
import { GET as aggregate } from '../../src/pages/sitemap-dynamic.xml';
import {
    HIDDEN_DESTINATION_STATES,
    PUBLIC_DESTINATION_STATE,
    servePublicDestinations
} from '../fixtures/public-destination-floor';

vi.mock('../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.hospeda.test',
    getSiteUrl: () => 'https://hospeda.test/',
    getCloudflareCacheTagEnvironment: () => 'test',
    isLoggingEnabled: () => false
}));
const { discover } = vi.hoisted(() => ({ discover: vi.fn() }));
vi.mock('../../src/lib/events/annual-agenda', () => ({
    annualAgendaPath: ({ year }: { year: number }) => `/eventos/agenda/${year}/`,
    discoverAgendaYears: discover
}));

function list(items: readonly object[]) {
    return Response.json({
        success: true,
        data: { items, pagination: { total: items.length, totalPages: items.length > 0 ? 1 : 0 } }
    });
}

const ER = '/argentina/litoral/entre-rios';
const destination = (id: string, slug: string, type: string, path: string, own = 0) => ({
    id,
    slug,
    destinationType: type,
    path,
    accommodationsCount: own,
    attractions: [],
    eventsCount: 0
});
const DESTINATIONS = [
    destination('country', 'argentina', 'COUNTRY', '/argentina'),
    destination('region', 'litoral', 'REGION', '/argentina/litoral'),
    destination('province', 'entre-rios', 'PROVINCE', ER),
    destination('dept', 'departamento-uruguay', 'DEPARTMENT', `${ER}/departamento-uruguay`),
    destination('city', 'colon', 'CITY', `${ER}/departamento-uruguay/colon`, 3)
];

function stubCatalog(rows: Record<string, readonly object[]>) {
    const fetch = vi.fn(async (target: string) => {
        const resource = new URL(target).pathname.split('/').at(-1) ?? '';
        return list(rows[resource] ?? []);
    });
    vi.stubGlobal('fetch', fetch);
    discover.mockResolvedValue({ years: [2026], degraded: false });
    return fetch;
}

const url = (path: string, locale = 'es') => `<loc>https://hospeda.test/${locale}${path}</loc>`;

afterEach(() => vi.unstubAllGlobals());

describe('sitemap — destination subtree (HOS-3154)', () => {
    it('lists a province with no own content but descendant content; country and region stay out', async () => {
        // Arrange
        const fetch = stubCatalog({ destinations: DESTINATIONS });

        // Act
        const response = await child({ params: { kind: 'destinations' } } as never);
        const xml = await response.text();

        // Assert
        expect(response.status).toBe(200);
        for (const locale of ['es', 'en', 'pt']) {
            expect(xml).toContain(url('/destinos/entre-rios/', locale));
            expect(xml).toContain(url('/destinos/departamento-uruguay/', locale));
        }
        expect(xml).not.toContain(url('/destinos/argentina/'));
        expect(xml).not.toContain(url('/destinos/litoral/'));
        // One catalog read, never a request per destination.
        const targets = fetch.mock.calls.map(([target]) => String(target));
        expect(targets.some((target) => target.includes('ancestorId'))).toBe(false);
        expect(targets.filter((target) => target.includes('/destinations'))).toHaveLength(1);
    });

    describe('a province whose only content sits under a hidden department', () => {
        // The hidden department stays IN the fixture with its hidden state; the
        // stub serves it the way the public list does (HOS-3154).
        const withDepartmentState = (state: object) =>
            DESTINATIONS.map((row) => ({
                ...row,
                ...PUBLIC_DESTINATION_STATE,
                ...(row.id === 'dept' ? state : {})
            }));

        it.each(HIDDEN_DESTINATION_STATES)('is left out when the department is $label', async ({
            state
        }) => {
            // Arrange
            stubCatalog({
                destinations: servePublicDestinations({ rows: withDepartmentState(state) })
            });

            // Act
            const xml = await (await child({ params: { kind: 'destinations' } } as never)).text();

            // Assert
            expect(xml).not.toContain(url('/destinos/entre-rios/'));
            expect(xml).not.toContain(url('/destinos/departamento-uruguay/'));
            expect(xml).toContain(url('/destinos/colon/'));
        });

        it('would be listed if the hidden department leaked past the floor (control)', async () => {
            // Arrange: the same fixture, served without the floor.
            stubCatalog({
                destinations: withDepartmentState(HIDDEN_DESTINATION_STATES[0].state)
            });

            // Act
            const xml = await (await child({ params: { kind: 'destinations' } } as never)).text();

            // Assert
            expect(xml).toContain(url('/destinos/entre-rios/'));
        });
    });

    it('lists the /alojamientos/ and /eventos/ of a department and a province with results only in descendants', async () => {
        // Arrange
        stubCatalog({
            destinations: DESTINATIONS,
            accommodations: [{ slug: 'stay', destinationId: 'city' }],
            events: [{ slug: 'show', location: { destinationId: 'city' } }]
        });

        // Act
        const response = await aggregate({ params: {} } as never);
        const xml = await response.text();

        // Assert
        expect(response.status).toBe(200);
        for (const slug of ['entre-rios', 'departamento-uruguay', 'colon']) {
            expect(xml).toContain(url(`/destinos/${slug}/alojamientos/`));
            expect(xml).toContain(url(`/destinos/${slug}/eventos/`));
        }
        for (const slug of ['argentina', 'litoral']) {
            expect(xml).not.toContain(url(`/destinos/${slug}/alojamientos/`));
            expect(xml).not.toContain(url(`/destinos/${slug}/eventos/`));
        }
    });

    it('HOS-3161: lists only flat destination URLs, never a hierarchical path', async () => {
        // Arrange: every fixture row carries its materialized hierarchical `path`.
        stubCatalog({
            destinations: DESTINATIONS,
            accommodations: [{ slug: 'stay', destinationId: 'city' }],
            events: [{ slug: 'show', location: { destinationId: 'city' } }]
        });

        // Act
        const xml = await (await aggregate({ params: {} } as never)).text();
        const destinationLocs = [...xml.matchAll(/<loc>([^<]*\/destinos\/[^<]*)<\/loc>/g)].map(
            (match) => new URL(match[1] ?? '').pathname
        );

        // Assert
        expect(destinationLocs.length).toBeGreaterThan(0);
        expect(xml).not.toContain('/destinos/argentina/litoral');
        for (const path of destinationLocs) {
            // The listing, /destinos/{slug}/ (+ alojamientos|eventos), or the flat
            // /destinos/{atraccion|lugar}/{slug}/ pages.
            expect(path).toMatch(
                /^\/(es|en|pt)\/destinos\/((atraccion|lugar)\/[a-z0-9-]+\/|[a-z0-9-]+\/((alojamientos|eventos)\/)?)?$/
            );
        }
    });
});
