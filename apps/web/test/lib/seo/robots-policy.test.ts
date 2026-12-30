/**
 * @file robots-policy.test.ts
 * @description HOS-369 AC-A3 — no user-agent may appear in two `robots.txt`
 * groups with conflicting root rules.
 *
 * The spec requires this guard to be **non-vacuous**: it must FAIL if the
 * Cloudflare managed block and the app block are concatenated as they are in
 * production today. A guard that only ever sees the app's own (already
 * consistent) output would pass forever while the real served file stays
 * broken — so the real managed block is checked in as a fixture and asserted
 * against directly.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildOgImagePath } from '../../../src/lib/og-template';
import type { RobotsGroup, RobotsRule } from '../../../src/lib/seo/robots-policy';
import { findConflictingRootRules, parseRobotsGroups } from '../../../src/lib/seo/robots-policy';

vi.mock('@/lib/env', () => ({
    getSiteUrl: vi.fn(() => 'https://hospeda.test'),
    getNoindexHosts: vi.fn(() => undefined)
}));

vi.mock('@/lib/noindex-hosts', () => ({
    parseNoindexHosts: vi.fn(() => ['staging.hospeda.com.ar'])
}));

const CLOUDFLARE_MANAGED_BLOCK = readFileSync(
    resolve(__dirname, '../../fixtures/cloudflare-managed-robots.txt'),
    'utf8'
);

/** The body this app actually emits for an indexable host. */
async function getAppBody(): Promise<string> {
    const { GET } = await import('../../../src/pages/robots.txt.js');
    const response = await GET({
        request: new Request('http://localhost/robots.txt', {
            headers: { host: 'hospeda.com.ar' }
        })
    } as never);
    return await response.text();
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

describe('parseRobotsGroups', () => {
    it('groups consecutive User-agent lines with the rules that follow', () => {
        const groups = parseRobotsGroups({
            body: 'User-agent: A\nUser-agent: B\nDisallow: /x\nAllow: /'
        });

        expect(groups).toHaveLength(1);
        expect(groups[0]?.userAgents).toEqual(['a', 'b']);
        expect(groups[0]?.rules).toEqual([
            { directive: 'disallow', value: '/x' },
            { directive: 'allow', value: '/' }
        ]);
    });

    it('starts a new group when a User-agent line follows a rule line', () => {
        const groups = parseRobotsGroups({
            body: 'User-agent: A\nDisallow: /\nUser-agent: B\nAllow: /'
        });

        expect(groups.map((g) => g.userAgents)).toEqual([['a'], ['b']]);
    });

    it('ignores comments and blank lines', () => {
        const groups = parseRobotsGroups({
            body: '# a comment\n\nUser-agent: A  # trailing\nDisallow: /  # here too\n'
        });

        expect(groups).toHaveLength(1);
        expect(groups[0]?.rules).toEqual([{ directive: 'disallow', value: '/' }]);
    });

    it('handles the real Cloudflare preamble shape (unknown field between rules)', () => {
        // Verbatim from production: `User-agent: *`, then the unrecognized
        // `Content-Signal:` field, then a real `Allow: /`. The unknown field
        // must neither be recorded as a rule nor swallow the `Allow` that
        // follows it, and the next `User-agent` must still start a NEW group —
        // otherwise `*` would absorb Amazonbot's `Disallow: /` and the guards
        // below would report a phantom conflict on `*`.
        const groups = parseRobotsGroups({
            body: 'User-agent: *\nContent-Signal: search=yes,ai-train=no,use=reference\nAllow: /\n\nUser-agent: Amazonbot\nDisallow: /'
        });

        expect(groups.map((g) => g.userAgents)).toEqual([['*'], ['amazonbot']]);
        expect(groups[0]?.rules).toEqual([{ directive: 'allow', value: '/' }]);
        expect(groups[1]?.rules).toEqual([{ directive: 'disallow', value: '/' }]);
    });

    it('ignores a Sitemap directive rather than recording it as a rule', () => {
        const groups = parseRobotsGroups({
            body: 'User-agent: *\nAllow: /\n\nSitemap: https://x.test/sitemap.xml\n'
        });

        expect(groups).toHaveLength(1);
        expect(groups[0]?.rules).toEqual([{ directive: 'allow', value: '/' }]);
    });
});

// ---------------------------------------------------------------------------
// Conflict detection
// ---------------------------------------------------------------------------

describe('findConflictingRootRules', () => {
    it('reports an agent granted root in one group and denied it in another', () => {
        const conflicts = findConflictingRootRules({
            body: 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /'
        });

        expect(conflicts).toEqual([
            { userAgent: 'gptbot', allowRootCount: 1, disallowRootCount: 1 }
        ]);
    });

    it('matches user-agent tokens case-insensitively (RFC 9309)', () => {
        const conflicts = findConflictingRootRules({
            body: 'User-agent: gptbot\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /'
        });

        expect(conflicts.map((c) => c.userAgent)).toEqual(['gptbot']);
    });

    it('does NOT treat a scoped Disallow as conflicting with Allow: /', () => {
        // This is the normal, correct shape of our own file. If scoped rules
        // counted, the guard would fire on every healthy robots.txt.
        const conflicts = findConflictingRootRules({
            body: 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /*?*categories='
        });

        expect(conflicts).toEqual([]);
    });

    it('reports nothing for a file with a single coherent policy per agent', () => {
        const conflicts = findConflictingRootRules({
            body: 'User-agent: *\nAllow: /\n\nUser-agent: Bytespider\nDisallow: /'
        });

        expect(conflicts).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// AC-A3 — applied to the real bodies
// ---------------------------------------------------------------------------

describe('AC-A3 — the app-generated robots.txt expresses one policy per agent', () => {
    it('emits no conflicting root rules on its own', async () => {
        const conflicts = findConflictingRootRules({ body: await getAppBody() });
        expect(conflicts).toEqual([]);
    });

    it('is non-vacuous: the app body really does declare root rules to check', async () => {
        // Without this, the assertion above would also pass on an empty file.
        const groups = parseRobotsGroups({ body: await getAppBody() });
        const rootAllow = groups.filter((g) =>
            g.rules.some((r) => r.directive === 'allow' && r.value === '/')
        );
        const rootDisallow = groups.filter((g) =>
            g.rules.some((r) => r.directive === 'disallow' && r.value === '/')
        );

        // `*` + 1 search engine (bingbot, HOS-585 G-3) + 6 citation agents
        // + 5 AI training agents (HOS-3074).
        // These counts are hand-maintained on purpose: deriving them from the
        // route's own constants would make the assertion agree with whatever
        // the file happens to emit, which is the opposite of a guard.
        expect(rootAllow.length).toBe(13);
        expect(rootDisallow.length).toBe(4); // 3 ex-Cloudflare + render crawler
    });

    it('states every agent exactly once, in exactly one direction (D-3)', async () => {
        // The whole point of WA-4: no agent may be readable as both allowed and
        // denied WITHIN this file. Cross-file conflicts are covered below.
        const groups = parseRobotsGroups({ body: await getAppBody() });
        const seen = new Map<string, number>();

        for (const group of groups) {
            for (const agent of group.userAgents) {
                seen.set(agent, (seen.get(agent) ?? 0) + 1);
            }
        }

        const duplicated = [...seen.entries()].filter(([, count]) => count > 1);
        expect(duplicated, `agents declared more than once: ${JSON.stringify(duplicated)}`).toEqual(
            []
        );
    });
});

/** Match the ASCII path-and-query examples used by this policy suite. */
function matchesPattern({ pattern, target }: { pattern: string; target: string }): boolean {
    if (!pattern) return false;
    const exact = pattern.endsWith('$');
    const prefix = exact ? pattern.slice(0, -1) : pattern;
    const regex = prefix
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${regex}${exact ? '$' : ''}`).test(target);
}

function isAllowed({ rules, target }: { rules: readonly RobotsRule[]; target: string }): boolean {
    let winner: RobotsRule | undefined;
    for (const rule of rules) {
        if (rule.directive !== 'allow' && rule.directive !== 'disallow') continue;
        if (!matchesPattern({ pattern: rule.value, target })) continue;
        // The fixtures use ASCII, so pattern length is also its octet length.
        if (
            !winner ||
            rule.value.length > winner.value.length ||
            (rule.value.length === winner.value.length && rule.directive === 'allow')
        ) {
            winner = rule;
        }
    }
    return winner?.directive !== 'disallow';
}

function rulesForAgent({ groups, agent }: { groups: readonly RobotsGroup[]; agent: string }) {
    const namedGroups = groups.filter((group) => group.userAgents.includes(agent.toLowerCase()));
    return (
        namedGroups.length ? namedGroups : groups.filter((g) => g.userAgents.includes('*'))
    ).flatMap((group) => group.rules);
}

const OG_URL = '/api/og/?title=x';
const PHOTO_OG_URL = buildOgImagePath({
    title: 'Hospeda',
    type: 'Hotel',
    image: 'https://example.test/hotel.jpg'
});
const API_URL = '/api/v1/public/amenities/';
const BLOCKED_PATHS = [
    API_URL,
    '/_server-islands/MobileMenuIsland/',
    '/es/presentacion/alojamientos/',
    '/es/feedback/',
    '/pt/mi-cuenta/',
    '/en/auth/signin/',
    '/en/auth/signup/',
    '/en/auth/forgot-password/',
    '/en/auth/reset-password/',
    '/en/auth/verify-email/',
    '/en/auth/verify-email-sent/'
];
const PUBLIC_URLS = ['/es/', '/es/alojamientos/tipo/hotel/'];

// Independent examples: an added directive needs a URL fixture, not a URL
// manufactured from the directive itself. Values simply represent filters.
const FACET_URLS = [
    ...[
        'types=HOTEL',
        'type=HOTEL',
        'complejos=solo',
        'amenities=wifi',
        'features=balcony',
        'minPrice=100',
        'maxPrice=200',
        'priceRange=100-200',
        'minRating=4',
        'minBedrooms=2',
        'minBathrooms=2',
        'hasWifi=true',
        'hasPool=true',
        'hasParking=true',
        'allowsPets=true',
        'isFeatured=true',
        'includeNoPrice=true',
        'includeNoReviews=true',
        'checkIn=2026-12-20',
        'checkOut=2026-12-21',
        'adults=2',
        'children=1',
        'latitude=-32',
        'longitude=-58',
        'radius=10',
        'poiId=123',
        'poiSlug=termas',
        'destinationId=123',
        'destinationIds=123,456',
        'sortBy=price',
        'q=hotel'
    ].map((query) => `/es/alojamientos/?${query}`),
    ...[
        'sortBy=date&categories=MUSIC',
        'category=MUSIC',
        'isFree=true',
        'when=weekend',
        'startDateAfter=2026-12-20',
        'startDateBefore=2026-12-21'
    ].map((query) => `/es/eventos/?${query}`),
    '/es/destinos/?attractions=termas',
    '/es/publicaciones/?publishedAfter=2026-12-20',
    '/es/publicaciones/?publishedBefore=2026-12-21',
    '/es/comer-y-salir/?businessLine=nightlife',
    '/es/comer-y-salir/?includeUnpriced=true'
];

describe('HOS-3083 — effective crawl rules', () => {
    it('supports the end anchor and prefers Allow when specificity ties', () => {
        const rules = [
            { directive: 'allow', value: '/es/alojamientos/$' },
            { directive: 'disallow', value: '/es/alojamientos/$' },
            { directive: 'disallow', value: '/es/alojamientos/' }
        ];

        expect(isAllowed({ rules, target: '/es/alojamientos/' })).toBe(true);
        expect(isAllowed({ rules, target: '/es/alojamientos/?type=HOTEL' })).toBe(false);
    });

    it('matches at least one representative URL with every emitted Allow and Disallow', async () => {
        const groups = parseRobotsGroups({ body: await getAppBody() });
        const urls = [...PUBLIC_URLS, ...BLOCKED_PATHS, ...FACET_URLS, OG_URL, PHOTO_OG_URL];

        for (const group of groups) {
            for (const { directive, value } of group.rules) {
                if (directive !== 'allow' && directive !== 'disallow') continue;
                expect(
                    urls.some((target) => matchesPattern({ pattern: value, target })),
                    `${group.userAgents.join(', ')}: ${directive}: ${value} matches no sample URL`
                ).toBe(true);
            }
        }
    });

    it('lists the OG exception before the API block in every permissive group', async () => {
        const groups = parseRobotsGroups({ body: await getAppBody() });

        for (const { userAgents, rules } of groups.filter((group) =>
            group.rules.some((rule) => rule.directive === 'allow' && rule.value === '/')
        )) {
            const og = rules.findIndex((r) => r.directive === 'allow' && r.value === '/api/og/');
            const api = rules.findIndex((r) => r.directive === 'disallow' && r.value === '/api/');
            expect(og, `${userAgents}: missing OG Allow`).toBeGreaterThanOrEqual(0);
            expect(api, `${userAgents}: API Disallow must follow the OG Allow`).toBeGreaterThan(og);
        }
    });

    it.each([
        '*',
        'Googlebot',
        'Googlebot-Image',
        'Twitterbot',
        'GPTBot',
        'ClaudeBot',
        'anthropic-ai',
        'CCBot',
        'Applebot-Extended'
    ])('lets %s crawl OG and public pages but not scoped blocks', async (agent) => {
        const groups = parseRobotsGroups({ body: await getAppBody() });
        const rules = rulesForAgent({ groups, agent });

        for (const target of [OG_URL, PHOTO_OG_URL, ...PUBLIC_URLS]) {
            expect(isAllowed({ rules, target }), `${agent}: ${target}`).toBe(true);
        }
        for (const target of [...BLOCKED_PATHS, ...FACET_URLS]) {
            expect(isAllowed({ rules, target }), `${agent}: ${target}`).toBe(false);
        }
    });

    it.each([
        'Amazonbot',
        'Bytespider',
        'meta-externalagent',
        'CloudflareBrowserRenderingCrawler'
    ])('keeps %s blocked even on OG and public pages', async (agent) => {
        const groups = parseRobotsGroups({ body: await getAppBody() });
        const rules = rulesForAgent({ groups, agent });

        expect(rules).toEqual([{ directive: 'disallow', value: '/' }]);
        for (const target of [OG_URL, PHOTO_OG_URL, API_URL, ...PUBLIC_URLS]) {
            expect(isAllowed({ rules, target }), `${agent}: ${target}`).toBe(false);
        }
    });
});

describe('AC-A3 — residual conflict with the Cloudflare managed block', () => {
    it('HOS-3074 opened the training crawlers: they now conflict with the managed block by design', async () => {
        // HOS-3074 (2026-12-16) revised D-3: GPTBot, ClaudeBot, CCBot and
        // Applebot-Extended are allowed by the app while the Cloudflare managed
        // block (fixture) still denies them. RFC 9309 least-restrictive-wins
        // means the app's Allow wins, which is the intended outcome. The
        // `anthropic-ai` token is not in the managed block so it is not flagged.
        // Google-Extended remains the older by-design residual.
        const served = `${CLOUDFLARE_MANAGED_BLOCK}\n${await getAppBody()}`;
        const conflicts = findConflictingRootRules({ body: served });

        expect(conflicts.map((c) => c.userAgent)).toEqual([
            'applebot-extended',
            'ccbot',
            'claudebot',
            'google-extended',
            'gptbot'
        ]);
    });

    it('WA-4 (historical) shrank the contradiction from four agents to exactly one', async () => {
        // Before WA-4 the served file contradicted itself for ccbot, claudebot,
        // google-extended AND gptbot: the app granted `Allow: /` to all four
        // while the managed block denied them, and least-restrictive-wins meant
        // the app silently won.
        //
        // Three of those are now denied on BOTH sides, so they agree. The one
        // that remains is `Google-Extended`, and it remains BY DESIGN: it is not
        // a crawler (zero requests), blocking it costs Gemini grounding, and
        // Google documents that it carries no Search ranking or inclusion
        // effect. Denying it to make this assertion green would be optimizing
        // the test over the product.
        //
        // This residual can ONLY be closed in the Cloudflare dashboard by
        // turning the managed content block off. Until that happens AC-A3 is
        // NOT fully satisfied for the served file, and this test says so out
        // loud rather than pretending otherwise.
        const served = `${CLOUDFLARE_MANAGED_BLOCK}\n${await getAppBody()}`;
        const conflicts = findConflictingRootRules({ body: served });

        // Superseded by HOS-3074: the training agents now conflict too (see
        // the test above). Google-Extended must still be flagged.
        expect(conflicts.map((c) => c.userAgent)).toContain('google-extended');
    });

    it('is non-vacuous: the detector still fires on a pre-WA-4-shaped file', async () => {
        // Guards the guard. If `findConflictingRootRules` ever silently stopped
        // detecting anything, the assertions above would pass for the wrong
        // reason. This reconstructs the exact shape production served before
        // WA-4 and requires all four conflicts back.
        const preWa4AppBlocks = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot']
            .map((ua) => `User-agent: ${ua}\nAllow: /\nDisallow: /api/`)
            .join('\n\n');
        const served = `${CLOUDFLARE_MANAGED_BLOCK}\n${preWa4AppBlocks}\n`;

        expect(findConflictingRootRules({ body: served }).map((c) => c.userAgent)).toEqual([
            'ccbot',
            'claudebot',
            'google-extended',
            'gptbot'
        ]);
    });

    it('does not flag agents the app never mentions (they are cleanly denied)', async () => {
        const served = `${CLOUDFLARE_MANAGED_BLOCK}\n${await getAppBody()}`;
        const flagged = new Set(findConflictingRootRules({ body: served }).map((c) => c.userAgent));

        // Blocked by Cloudflare, never granted by the app → no contradiction.
        // (`applebot-extended` was here until HOS-3074 opened it.)
        for (const agent of [
            'amazonbot',
            'bytespider',
            'cloudflarebrowserrenderingcrawler',
            'meta-externalagent'
        ]) {
            expect(flagged.has(agent), `${agent} should not be flagged`).toBe(false);
        }
    });

    it('does not flag `*` — BOTH sides grant it Allow: /', async () => {
        // Verified against the live file on 2026-07-31: Cloudflare's `*` group
        // carries its own `Allow: /` alongside the Content-Signal line. So `*`
        // is allowed twice, never contradicted. (This is also why `Applebot`,
        // which no group names, falls through to `Allow: /` and crawls
        // unthrottled — 326,810 requests/day, spec §5.10.)
        const served = `${CLOUDFLARE_MANAGED_BLOCK}\n${await getAppBody()}`;
        const conflicts = findConflictingRootRules({ body: served });

        expect(conflicts.map((c) => c.userAgent)).not.toContain('*');
    });

    it('confirms the fixture really does grant `*` Allow: / on the Cloudflare side', async () => {
        // Non-vacuity for the assertion above: if the fixture silently lost that
        // line, the test would still pass but for the wrong reason. An earlier
        // hand-written fixture did exactly that.
        const cloudflareStarGroup = parseRobotsGroups({ body: CLOUDFLARE_MANAGED_BLOCK }).find(
            (group) => group.userAgents.includes('*')
        );

        expect(cloudflareStarGroup?.rules).toEqual([{ directive: 'allow', value: '/' }]);
    });
});
