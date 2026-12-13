import type { WhatsNewEntry } from '@repo/schemas';
import { DynamicBlockConfigSchema } from '@repo/schemas';
import { createAdjustableClock } from '@repo/test-clock';
import { expect, it } from 'vitest';
import {
    createWhatsNewSource,
    isWhatsNewEntryVisible,
    WHATS_NEW_ACTIVATION_LOOKBACK_DAYS
} from '../../src/services/newsletter/whats-new-source';

const DAY_MS = 24 * 60 * 60 * 1000;

const entry: WhatsNewEntry = {
    id: 'new',
    publishedAt: '2026-12-10T13:00:00Z',
    highlight: false,
    section: 'traveler',
    title: { es: 'Título', en: 'Title' },
    body: { es: '**Cuerpo**\n\n<script>ignored()</script>' },
    image: 'https://example.com/cover.png',
    roles: ['USER']
};

it('includes the slot boundary, excludes entries older than the lookback, future and on-promotion entries, and renders a localized safe card', async () => {
    const clock = createAdjustableClock({ start: new Date(entry.publishedAt) });
    const activatedAt = new Date('2026-12-03T13:00:00Z');
    const entries: WhatsNewEntry[] = [
        entry,
        { ...entry, id: 'old', publishedAt: new Date(+activatedAt - DAY_MS * 7 - 1).toISOString() },
        { ...entry, id: 'promotion', publishedAt: 'on-promotion' },
        { ...entry, id: 'future', publishedAt: '2026-12-10T13:00:01Z' }
    ];
    const source = createWhatsNewSource({ entries });
    const block = DynamicBlockConfigSchema.parse({
        blockKey: 'news-block',
        params: {},
        entityType: 'WHATS_NEW',
        source: 'published_since_last_edition',
        count: 1,
        minItems: 1,
        ifBelowMin: 'skip_run',
        excludeRecentEditions: 0,
        fillWithRepeats: false
    });
    const whatsNewEdition = { activatedAt, slotAt: clock.now() };

    const ids = await source.fetchCandidates({
        block,
        now: clock.now(),
        whatsNewEdition,
        excludeIds: [],
        limit: 12
    });
    const cards = await source.loadCards({ ids, locales: ['en', 'pt'] });
    const rechecked = await source.revalidate({
        block,
        ids,
        now: clock.now(),
        whatsNewEdition: {
            ...whatsNewEdition,
            activatedAt: new Date(+clock.now() + DAY_MS * 7 + 1)
        }
    });

    expect(ids).toHaveLength(1);
    const [card] = cards.values();
    expect(card?.en).toMatchObject({
        name: 'Title',
        imageUrl: entry.image,
        bodyHtml: '<p><strong>Cuerpo</strong></p>\n'
    });
    expect(card?.pt?.name).toBe('Título');
    expect(rechecked.validIds).toEqual([]);
});

it('includes public and tourist entries for guests and owners, but restricts host-only entries', () => {
    const hostOnly = { ...entry, roles: ['HOST'] } satisfies WhatsNewEntry;

    expect(
        isWhatsNewEntryVisible({ entry: { ...entry, roles: undefined }, recipientRoles: [] })
    ).toBe(true);
    expect(isWhatsNewEntryVisible({ entry, recipientRoles: [] })).toBe(true);
    expect(isWhatsNewEntryVisible({ entry, recipientRoles: ['HOST'] })).toBe(true);
    expect(isWhatsNewEntryVisible({ entry: hostOnly, recipientRoles: ['HOST'] })).toBe(true);
    expect(isWhatsNewEntryVisible({ entry: hostOnly, recipientRoles: [] })).toBe(false);
});

it.each([
    { audienceRoles: undefined, expected: ['Title', 'Public'] },
    { audienceRoles: ['HOST'], expected: ['Title', 'Public', 'Host'] }
])('limits catalog candidates and revalidation to audience $audienceRoles', async ({
    audienceRoles,
    expected
}) => {
    const entries: WhatsNewEntry[] = [
        entry,
        { ...entry, id: 'public', roles: undefined, title: { es: 'Public' } },
        { ...entry, id: 'host', roles: ['HOST'], title: { es: 'Host' } },
        { ...entry, id: 'admin', roles: ['ADMIN'], title: { es: 'Admin' } }
    ];
    const source = createWhatsNewSource({ entries });
    const now = new Date(entry.publishedAt);
    const query = {
        block: DynamicBlockConfigSchema.parse({
            blockKey: 'news-block',
            entityType: 'WHATS_NEW',
            source: 'published_since_last_edition',
            params: {},
            count: 1,
            minItems: 1,
            ifBelowMin: 'skip_run',
            excludeRecentEditions: 0,
            fillWithRepeats: false
        }),
        now,
        whatsNewEdition: { activatedAt: now, slotAt: now },
        excludeIds: [],
        limit: 10
    };
    const allIds = await source.fetchCandidates({ ...query, audienceRoles: ['HOST', 'ADMIN'] });

    const ids = await source.fetchCandidates({ ...query, audienceRoles });
    const rechecked = await source.revalidate({ ...query, ids: allIds, audienceRoles });
    const cards = await source.loadCards({ ids: allIds, locales: ['en'], audienceRoles });

    expect([...cards.values()].map((card) => card.en?.name).sort()).toEqual([...expected].sort());
    expect([...cards.keys()]).toEqual(ids);
    expect(rechecked.validIds).toEqual(ids);
    expect(rechecked.dropped).toHaveLength(entries.length - expected.length);
});

const lookbackBlock = DynamicBlockConfigSchema.parse({
    blockKey: 'news-block',
    params: {},
    entityType: 'WHATS_NEW',
    source: 'published_since_last_edition',
    count: 1,
    minItems: 1,
    ifBelowMin: 'skip_run',
    excludeRecentEditions: 0,
    fillWithRepeats: false
});

it('uses a 7 day activation lookback', () => {
    expect(WHATS_NEW_ACTIVATION_LOOKBACK_DAYS).toBe(7);
});

it('includes entries from the week before activation and excludes older ones, in candidates and revalidation', async () => {
    const activatedAt = new Date('2026-12-10T13:00:00Z');
    const slotAt = new Date('2026-12-17T13:00:00Z');
    const at = (offsetMs: number) => new Date(+activatedAt + offsetMs).toISOString();
    const source = createWhatsNewSource({
        entries: [
            { ...entry, id: 'three-days-before', publishedAt: at(-3 * DAY_MS) },
            { ...entry, id: 'seven-days-before', publishedAt: at(-7 * DAY_MS) },
            { ...entry, id: 'eight-days-before', publishedAt: at(-8 * DAY_MS) }
        ]
    });
    const query = {
        block: lookbackBlock,
        now: slotAt,
        whatsNewEdition: { activatedAt, slotAt },
        excludeIds: [],
        limit: 10
    };

    const ids = await source.fetchCandidates(query);
    const rechecked = await source.revalidate({ ...query, ids });

    expect(ids).toHaveLength(2);
    expect(rechecked.validIds).toEqual(ids);
    expect(rechecked.dropped).toEqual([]);
});

it('does not resend an entry already acknowledged by an earlier edition', async () => {
    const activatedAt = new Date('2026-12-10T13:00:00Z');
    const slotAt = new Date('2026-12-17T13:00:00Z');
    const source = createWhatsNewSource({
        entries: [{ ...entry, id: 'prior', publishedAt: '2026-12-08T13:00:00Z' }]
    });
    const query = {
        block: lookbackBlock,
        now: slotAt,
        whatsNewEdition: { activatedAt, slotAt },
        limit: 10
    };
    const [first] = await source.fetchCandidates({ ...query, excludeIds: [] });

    const second = await source.fetchCandidates({ ...query, excludeIds: [first as string] });

    expect(first).toBeDefined();
    expect(second).toEqual([]);
});

it('attaches the localized section heading and rank to every card (HOS-2985)', async () => {
    const source = createWhatsNewSource({
        entries: [
            { ...entry, id: 'venue-entry', section: 'venue', roles: ['VENUE_OWNER'] },
            { ...entry, id: 'traveler-entry', section: 'traveler' }
        ]
    });
    const block = DynamicBlockConfigSchema.parse({
        blockKey: 'news-block',
        params: {},
        entityType: 'WHATS_NEW',
        source: 'published_since_last_edition',
        count: 1,
        minItems: 1,
        ifBelowMin: 'skip_run',
        excludeRecentEditions: 0,
        fillWithRepeats: false
    });
    const slotAt = new Date('2026-12-10T13:00:00Z');
    const ids = await source.fetchCandidates({
        block,
        now: slotAt,
        whatsNewEdition: { activatedAt: new Date('2026-12-03T13:00:00Z'), slotAt },
        excludeIds: [],
        limit: 10,
        audienceRoles: ['USER', 'VENUE_OWNER']
    });

    const cards = await source.loadCards({
        ids,
        locales: ['es', 'en', 'pt'],
        audienceRoles: ['USER', 'VENUE_OWNER']
    });

    const sections = [...cards.values()].map((card) => ({
        es: card.es?.section,
        en: card.en?.section?.title,
        pt: card.pt?.section?.title
    }));
    expect(sections).toContainEqual({
        es: { key: 'venue', rank: 1, title: 'Para tus locales' },
        en: 'For your venues',
        pt: 'Para os seus estabelecimentos'
    });
    expect(sections.map(({ es }) => es?.key).sort()).toEqual(['traveler', 'venue']);
});

it('shows a provider entry only to a recipient flagged as provider (HOS-2985)', () => {
    const providerEntry = {
        ...entry,
        section: 'provider',
        roles: undefined
    } satisfies WhatsNewEntry;

    expect(isWhatsNewEntryVisible({ entry: providerEntry, recipientRoles: ['HOST'] })).toBe(false);
    expect(isWhatsNewEntryVisible({ entry: providerEntry, recipientRoles: ['PROVIDER'] })).toBe(
        true
    );
});
