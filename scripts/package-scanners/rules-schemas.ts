/**
 * @file rules-schemas.ts
 * @description The `packages/schemas` scanners of `check:package-scanners` (HOS-2808
 * T-7.4). Each rule keeps the header of the vitest file it replaces, including what it
 * cannot see.
 */

import { type ScannerRule, type SourceTree, scanFloor } from './core.js';

const SRC = 'packages/schemas/src';
const T = 'packages/schemas/test';

/** A `url:` property validated with the permissive builder (one line or wrapped). */
export const PERMISSIVE_URL = /^\s*url:\s*z\s*\n?\s*\.?string\(\)\s*\.url\(/m;
/** The same spread over several lines, as Biome sometimes formats it. */
export const PERMISSIVE_URL_MULTILINE = /^\s*url:\s*z\s*$\s*^\s*\.string\(\)$\s*^\s*\.url\(/m;

/**
 * H-22: no schema that persists an entity media asset validates its `url` with the
 * permissive `z.string().url()` (it accepts `blob:`, `data:` and `javascript:`). Pinned file
 * list (a discovery walk that matched nothing would pass vacuously); each listed file must
 * exist and reference `mediaAssetUrl`. Deliberately NOT every `z.string().url()`: a profile
 * link or an OG image setting are other contracts.
 */
const mediaAssetUrl: ScannerRule = {
    id: 'media-asset-url',
    origin: `${T}/common/media-asset-url.guard.test.ts`,
    check: ({ tree }) =>
        [
            'common/media.schema.ts',
            'common/content-media.schema.ts',
            'common/listing-media.schema.ts',
            'entities/accommodation/subtypes/accommodation.media.schema.ts',
            // HOS-3160 moved the accommodation HTTP media shapes (the only
            // remaining `mediaAssetUrl` users on this entity) into their own
            // sibling module; the host schema no longer declares a media URL.
            'entities/accommodation/accommodation.media.http.schema.ts',
            'entities/experience/subtypes/experience.media.schema.ts',
            'entities/venue/subtypes/venue.media.schema.ts'
        ].flatMap((rel) => {
            const source = tree.read(`${SRC}/${rel}`);
            const out: string[] = [];
            if (source.length === 0) out.push(`${rel}: empty`);
            if (PERMISSIVE_URL.test(source) || PERMISSIVE_URL_MULTILINE.test(source)) {
                out.push(
                    `${rel}: url uses the permissive z.string().url(); use mediaAssetUrl() from common/media.schema.ts`
                );
            }
            if (!source.includes('mediaAssetUrl'))
                out.push(`${rel}: does not reference mediaAssetUrl`);
            return out;
        })
};

/** Shapes of a hand-written http/https scheme check. */
export const SCHEME_CHECKS: readonly RegExp[] = [
    /protocol:\s*\/\^?\(?https?/,
    /\.startsWith\(\s*['"`]https?:/,
    /new RegExp\(\s*['"`]\^\(?https?/
];

/**
 * HOS-703: the http/https scheme allow-list has ONE declaration in this package,
 * `common/safe-external-url.schema.ts`. Catches a `protocol: /^https?/` regex, a
 * `.startsWith('http...')` prefix test and a hand-built `new RegExp('^https?...')`. The
 * exemptions require HTTPS ONLY (stricter, not a copy); each must still exist and match.
 */
const safeExternalUrl: ScannerRule = {
    id: 'safe-external-url',
    origin: `${T}/common/safe-external-url.guard.test.ts`,
    check: ({ tree }) => {
        const exemptions = new Set([
            'entities/venue/venue.schema.ts',
            'entities/venue/venue.http.schema.ts',
            'entities/venue/subtypes/venue.event.schema.ts',
            'entities/accommodation-calendar-sync/accommodation-calendar-sync.http.schema.ts'
        ]);
        const sourceOfTruth = 'common/safe-external-url.schema.ts';
        const files = tree
            .walk({ dir: SRC, skipDir: (name) => name === '__tests__' })
            .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'))
            .map((path) => path.slice(SRC.length + 1));
        const checks = (rel: string): boolean =>
            SCHEME_CHECKS.some((pattern) => pattern.test(tree.read(`${SRC}/${rel}`)));
        const out = files
            .filter((rel) => rel !== sourceOfTruth && !exemptions.has(rel) && checks(rel))
            .map(
                (rel) =>
                    `${rel}: hand-writes a scheme check; use safeExternalUrl() / SAFE_EXTERNAL_URL_PROTOCOL`
            );
        for (const rel of exemptions) {
            if (!files.includes(rel)) out.push(`${rel}: exempt but renamed or removed`);
            else if (!checks(rel)) out.push(`${rel}: no longer needs its exemption`);
        }
        if (
            !tree
                .read(`${SRC}/${sourceOfTruth}`)
                .includes("SAFE_EXTERNAL_URL_SCHEMES = ['http', 'https']")
        ) {
            out.push(
                `${sourceOfTruth}: must declare SAFE_EXTERNAL_URL_SCHEMES = ['http', 'https']`
            );
        }
        return out;
    }
};

/** `relative/path.ts:paramKey` of every reviewed non-enum array param. */
const NON_ENUM_ARRAY_PARAMS: readonly string[] = [
    'entities/post/post.http.schema.ts:tags',
    'entities/event/event.http.schema.ts:tags',
    'entities/destination/destination.http.schema.ts:tags',
    'entities/eventLocation/eventLocation.http.schema.ts:destinationIds',
    'entities/accommodation/accommodation.http.schema.ts:destinationIds',
    'entities/attraction/attraction.http.schema.ts:destinations',
    'entities/attraction/attraction.http.schema.ts:icons',
    'entities/point-of-interest/point-of-interest.http.schema.ts:destinations',
    'entities/feature/feature.query.schema.ts:categories',
    'entities/feature/feature.http.schema.ts:categories',
    'entities/amenity/amenity.http.schema.ts:categories',
    'entities/postSponsor/postSponsor.http.schema.ts:industries',
    'entities/postSponsor/postSponsor.http.schema.ts:names',
    'entities/eventOrganizer/eventOrganizer.http.schema.ts:emails',
    'entities/eventOrganizer/eventOrganizer.http.schema.ts:names',
    'entities/userBookmark/userBookmark.http.schema.ts:userIds',
    'entities/userBookmark/userBookmark.http.schema.ts:accommodationIds',
    'entities/userBookmark/userBookmark.http.schema.ts:destinationIds',
    'entities/userBookmark/userBookmark.http.schema.ts:postIds',
    'entities/userBookmark/userBookmark.http.schema.ts:tagIds',
    'entities/userBookmark/userBookmark.http.schema.ts:eventIds'
];

/**
 * Fail-closed guard (HOS-1974): an array query param cannot skip enum validation. Whether
 * a param is an enum is a semantic fact a regex cannot see, so every bare
 * `createArrayQueryParam` call must be on the reviewed allowlist; a call the scan cannot
 * attribute to a key (aliased, spread, wrapped) and a stale entry both fail.
 */
const arrayQueryParamEnum: ScannerRule = {
    id: 'array-query-param-enum',
    origin: `${T}/array-query-param-enum.guard.test.ts`,
    check: ({ tree }) => {
        const found = new Set<string>();
        const unkeyed: string[] = [];
        for (const file of tree.walk({ dir: SRC }).filter((path) => path.endsWith('.ts'))) {
            const rel = file.slice(SRC.length + 1);
            if (rel === 'api/http/base-http.schema.ts') continue;
            const code = tree
                .read(file)
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/^\s*\/\/.*$/gm, '');
            const keyed = [...code.matchAll(/(\w+)\s*:\s*createArrayQueryParam\s*\(/g)];
            for (const match of keyed) found.add(`${rel}:${match[1]}`);
            if ([...code.matchAll(/createArrayQueryParam\s*\(/g)].length !== keyed.length)
                unkeyed.push(rel);
        }
        const allowed = new Set(NON_ENUM_ARRAY_PARAMS);
        return [
            ...(found.size > 10 ? [] : [`found ${found.size} bare call(s), expected > 10`]),
            ...[...found]
                .filter((entry) => !allowed.has(entry))
                .map(
                    (entry) =>
                        `${entry}: use createEnumArrayQueryParam, or add it to the reviewed allowlist with a reason`
                ),
            ...unkeyed.map(
                (rel) => `${rel}: a createArrayQueryParam call the scan cannot attribute to a key`
            ),
            ...NON_ENUM_ARRAY_PARAMS.filter((entry) => !found.has(entry)).map(
                (entry) => `${entry}: stale allowlist entry`
            )
        ];
    }
};

/** Source with string literals (first, line-bounded) and then comments blanked out. */
export function codeOnly(source: string): string {
    return source
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ');
}

/** The accommodation tiers, used for discovery. */
export const ACCOMMODATION_TIER =
    /\bAccommodation(?:Public|Protected|Admin|Read)?(?:Card|Detail)?Schema\b/;

const ENTITIES = `${SRC}/entities`;
const EMBEDDERS = [
    'ownerPromotion/owner-promotion.access.schema.ts',
    'post/post.access.schema.ts',
    'accommodationReview/accommodationReview.access.schema.ts'
] as const;
const EMBED_ALLOWED = new Set([
    ...EMBEDDERS,
    'accommodation/accommodation.batch.schema.ts',
    'accommodation/accommodation.crud.schema.ts',
    'accommodation/accommodation.query.schema.ts',
    'accommodation/accommodation.relations.schema.ts',
    // HOS-354: not a nested card. It IS the public detail payload, built by the same
    // function as the public route, so the rich-description gate does reach it.
    'listing-preview/listing-preview.http.schema.ts'
]);

/** Every schema exported by the accommodation module, read off disk. */
function accommodationSchemaNames(tree: SourceTree): Set<string> {
    const dir = `${ENTITIES}/accommodation`;
    const names = new Set<string>();
    for (const file of tree.walk({ dir, shallow: true }).filter((path) => path.endsWith('.ts'))) {
        for (const match of tree.read(file).matchAll(/export const (Accommodation\w*Schema)\b/g)) {
            names.add(match[1] ?? '');
        }
    }
    return names;
}

/**
 * BETA-199: discovery guard for NEW nested embeds of an accommodation. A nested
 * accommodation is never reached by the rich-description gate, so a schema referencing an
 * accommodation tier must be on the reviewed list (covered by the card tests), and each
 * embedder may name only the card tiers or the admin tier. Gap, stated: a fourth embedder
 * reaching straight for `AccommodationWithRelationsSchema` is not discovered (the discovery
 * regex matches the tiers only).
 */
const nestedEmbed: ScannerRule = {
    id: 'accommodation-nested-embed',
    origin: `${T}/entities/accommodation/nested-embed.guard.test.ts`,
    check: ({ tree }) => {
        const defining = new Set([
            'accommodation/accommodation.access.schema.ts',
            'accommodation/accommodation.schema.ts'
        ]);
        const all = tree.walk({ dir: ENTITIES }).filter((path) => path.endsWith('.ts'));
        const found = all
            .map((path) => path.slice(ENTITIES.length + 1))
            .filter((name) => !defining.has(name))
            .filter((name) => ACCOMMODATION_TIER.test(codeOnly(tree.read(`${ENTITIES}/${name}`))))
            .sort();
        const out = [
            ...scanFloor({ label: ENTITIES, files: all }),
            ...found
                .filter((name) => !EMBED_ALLOWED.has(name))
                .map(
                    (name) =>
                        `${name}: references an accommodation schema without card-test coverage; embed a card tier and add the relation to the card tests`
                )
        ];
        for (const embedder of EMBEDDERS)
            if (!found.includes(embedder)) out.push(`${embedder}: no longer found by discovery`);
        if (found.length !== EMBED_ALLOWED.size)
            out.push(`discovery found ${found.length} file(s), expected ${EMBED_ALLOWED.size}`);
        const schemas = accommodationSchemaNames(tree);
        const embeddable = new Set([
            'AccommodationPublicCardSchema',
            'AccommodationProtectedCardSchema',
            'AccommodationAdminSchema'
        ]);
        for (const embedder of EMBEDDERS) {
            const stripped = codeOnly(tree.read(`${ENTITIES}/${embedder}`));
            const named = [...schemas]
                .filter((name) => new RegExp(`\\b${name}\\b`).test(stripped))
                .sort();
            if (named.length === 0) out.push(`${embedder}: names no accommodation schema`);
            for (const name of named.filter((n) => !embeddable.has(n)))
                out.push(`${embedder}: names ${name}, not an embeddable tier`);
        }
        return out;
    }
};

/** The packages/schemas scanners. */
export const SCHEMAS_RULES: readonly ScannerRule[] = [
    mediaAssetUrl,
    safeExternalUrl,
    arrayQueryParamEnum,
    nestedEmbed
];
