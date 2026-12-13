/**
 * @file rules-seed-fixtures.ts
 * @description The seed fixture consistency checks of `check:package-scanners` (HOS-2808
 * T-7.4): the `packages/seed/src/data` JSON baselines, validated statically. Each rule
 * keeps the header of the vitest file it replaces. None of them runs the seeder or proves
 * a row reaches a deployed environment (that is `scripts/check-seed-dual-write.sh`).
 */

import { type ScannerRule, type SourceTree, scanFloor } from './core.js';

const DATA = 'packages/seed/src/data';
const T = 'packages/seed/test';

/** A parsed fixture. */
type Fixture = Record<string, unknown>;

/** The `.json` files directly in `dir`, sorted, with their parsed content. */
function jsonFiles(args: {
    readonly tree: SourceTree;
    readonly dir: string;
    readonly recursive?: boolean;
}): { readonly file: string; readonly data: Fixture }[] {
    return args.tree
        .walk({ dir: args.dir, shallow: !args.recursive })
        .filter((path) => path.endsWith('.json'))
        .map((path) => ({
            file: path.slice(args.dir.length + 1),
            data: JSON.parse(args.tree.read(path)) as Fixture
        }));
}

/** Messages for duplicate values of `field` across `items`. */
function duplicates(args: {
    readonly label: string;
    readonly values: readonly unknown[];
}): string[] {
    return new Set(args.values).size === args.values.length
        ? []
        : [`${args.label}: duplicate values`];
}

const COLORS = new Set([
    'RED',
    'BLUE',
    'GREEN',
    'YELLOW',
    'ORANGE',
    'PURPLE',
    'PINK',
    'BROWN',
    'GREY',
    'WHITE',
    'CYAN',
    'MAGENTA',
    'LIGHT_BLUE',
    'LIGHT_GREEN'
]);
const LIFECYCLE = new Set(['ACTIVE', 'INACTIVE', 'DRAFT', 'ARCHIVED']);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Shape errors of one tag fixture. */
function tagShape(args: {
    readonly file: string;
    readonly data: Fixture;
    readonly postTag: boolean;
}): string[] {
    const { file, data } = args;
    const nonEmpty = (field: string): boolean =>
        typeof data[field] === 'string' && (data[field] as string).length > 0;
    const out: string[] = [];
    for (const field of ['name', 'description'])
        if (!nonEmpty(field)) out.push(`${file}: ${field} must be a non-empty string`);
    if (!COLORS.has(data.color as string))
        out.push(`${file}: color ${String(data.color)} is not a TagColorEnum value`);
    if (!LIFECYCLE.has(data.lifecycleState as string))
        out.push(`${file}: lifecycleState ${String(data.lifecycleState)} is not valid`);
    if (args.postTag && !(typeof data.slug === 'string' && SLUG.test(data.slug)))
        out.push(`${file}: slug ${String(data.slug)} is not URL-safe`);
    if (!args.postTag && 'slug' in data)
        out.push(`${file}: INTERNAL/SYSTEM tags must NOT have a slug`);
    return out;
}

/**
 * SPEC-086 T-038: the reclassified tag seed JSONs. Exactly 25 `internal-*` and 30 `system-*`
 * files (and nothing else) in `tag/`, 34 in `postTag/`; every one parses with the right
 * shape; no duplicate name per group; PostTag slugs are unique and URL-safe.
 */
const tagFiles: ScannerRule = {
    id: 'seed-tag-files',
    origin: `${T}/data/tag-files.test.ts`,
    check: ({ tree }) => {
        const tags = jsonFiles({ tree, dir: `${DATA}/tag` });
        const postTags = jsonFiles({ tree, dir: `${DATA}/postTag` });
        const out: string[] = [];
        for (const [prefix, count] of [
            ['internal-', 25],
            ['system-', 30]
        ] as const) {
            const group = tags.filter(({ file }) => file.startsWith(prefix));
            if (group.length !== count)
                out.push(`tag/${prefix}*: ${group.length} file(s), expected ${count}`);
            out.push(...group.flatMap((item) => tagShape({ ...item, postTag: false })));
            out.push(
                ...duplicates({
                    label: `tag/${prefix}* names`,
                    values: group.map(({ data }) => data.name)
                })
            );
        }
        out.push(
            ...tags
                .filter(({ file }) => !file.startsWith('internal-') && !file.startsWith('system-'))
                .map(({ file }) => `tag/${file}: unexpected file`)
        );
        if (tags.length !== 55) out.push(`tag/: ${tags.length} file(s), expected 55`);
        if (postTags.length !== 34) out.push(`postTag/: ${postTags.length} file(s), expected 34`);
        out.push(...postTags.flatMap((item) => tagShape({ ...item, postTag: true })));
        out.push(
            ...duplicates({ label: 'postTag names', values: postTags.map(({ data }) => data.name) })
        );
        out.push(
            ...duplicates({ label: 'postTag slugs', values: postTags.map(({ data }) => data.slug) })
        );
        return out;
    }
};

/** Errors common to sponsorship levels and packages. */
function sponsorshipCommon(args: {
    readonly kind: string;
    readonly items: readonly { file: string; data: Fixture }[];
    readonly fields: readonly string[];
}): string[] {
    const out: string[] = [];
    for (const { file, data } of args.items) {
        for (const field of args.fields)
            if (!(field in data)) out.push(`${args.kind}/${file}: missing ${field}`);
        const price = data.priceAmount;
        if (!(typeof price === 'number' && price > 0 && Number.isInteger(price)))
            out.push(`${args.kind}/${file}: priceAmount must be a positive integer (centavos)`);
        if (typeof data.isActive !== 'boolean')
            out.push(`${args.kind}/${file}: isActive must be a boolean`);
    }
    out.push(
        ...duplicates({
            label: `${args.kind} sortOrder`,
            values: args.items.map(({ data }) => data.sortOrder)
        })
    );
    out.push(
        ...duplicates({
            label: `${args.kind} slug`,
            values: args.items.map(({ data }) => data.slug)
        })
    );
    return out;
}

/** TEST:1626:7: the five sponsorship level seeds and the three sponsorship package seeds. */
const sponsorshipSeeds: ScannerRule = {
    id: 'seed-sponsorship',
    origin: `${T}/sponsorship-seeds.test.ts`,
    check: ({ tree }) => {
        const levels = jsonFiles({ tree, dir: `${DATA}/sponsorshipLevel` });
        const packages = jsonFiles({ tree, dir: `${DATA}/sponsorshipPackage` });
        const out: string[] = [];
        if (levels.length !== 5)
            out.push(`sponsorshipLevel/: ${levels.length} file(s), expected 5`);
        if (packages.length !== 3)
            out.push(`sponsorshipPackage/: ${packages.length} file(s), expected 3`);
        out.push(
            ...sponsorshipCommon({
                kind: 'sponsorshipLevel',
                items: levels,
                fields: [
                    'id',
                    'slug',
                    'name',
                    'targetType',
                    'tier',
                    'priceAmount',
                    'priceCurrency',
                    'benefits',
                    'sortOrder',
                    'isActive'
                ]
            })
        );
        for (const { file, data } of levels) {
            if (!(Array.isArray(data.benefits) && data.benefits.length > 0))
                out.push(`sponsorshipLevel/${file}: benefits must be a non-empty array`);
            if (!['event', 'post'].includes(data.targetType as string))
                out.push(`sponsorshipLevel/${file}: invalid targetType`);
            if (
                !['bronze', 'silver', 'gold', 'platinum', 'standard', 'premium'].includes(
                    data.tier as string
                )
            )
                out.push(`sponsorshipLevel/${file}: invalid tier`);
        }
        out.push(
            ...sponsorshipCommon({
                kind: 'sponsorshipPackage',
                items: packages,
                fields: [
                    'id',
                    'slug',
                    'name',
                    'priceAmount',
                    'priceCurrency',
                    'includedPosts',
                    'includedEvents',
                    'sortOrder',
                    'isActive'
                ]
            })
        );
        const levelIds = new Set(levels.map(({ data }) => data.id));
        for (const { file, data } of packages) {
            if (!((data.includedPosts as number) >= 0 && (data.includedEvents as number) >= 0))
                out.push(`sponsorshipPackage/${file}: negative included counts`);
            if (data.eventLevelId && !levelIds.has(data.eventLevelId))
                out.push(`sponsorshipPackage/${file}: unknown eventLevelId`);
        }
        return out;
    }
};

/** The 22 CITY destination seeds, sorted by file. */
function cityDestinations(tree: SourceTree): { readonly file: string; readonly data: Fixture }[] {
    return jsonFiles({ tree, dir: `${DATA}/destination` })
        .filter(({ data }) => data.destinationType === 'CITY')
        .sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * SPEC-158: destination rich content and structured FAQs. The 22 CITY seeds each have a
 * markdown description of 30 to 8000 characters and 5 to 7 FAQs (question 10-300, answer
 * 10-2000 characters, bounds mirrored from BaseFaqSchema) covering the four baseline
 * categories.
 */
const destinationContentFaqs: ScannerRule = {
    id: 'seed-destination-content-faqs',
    origin: `${T}/destination-content-faqs.test.ts`,
    check: ({ tree }) => {
        const cities = cityDestinations(tree);
        const out: string[] =
            cities.length === 22 ? [] : [`${cities.length} CITY destination(s), expected 22`];
        for (const { file, data } of cities) {
            const d = data.description;
            if (!(typeof d === 'string' && d.length >= 30 && d.length <= 8000))
                out.push(`${file}: description must be 30-8000 characters`);
            const faqs = (data.faqs ?? []) as {
                question?: unknown;
                answer?: unknown;
                category?: unknown;
            }[];
            if (faqs.length === 0) {
                out.push(`${file}: ships no FAQs`);
                continue;
            }
            if (faqs.length < 5 || faqs.length > 7)
                out.push(`${file}: ${faqs.length} FAQs, expected 5-7`);
            for (const faq of faqs) {
                const q = faq.question;
                const a = faq.answer;
                if (!(typeof q === 'string' && q.length >= 10 && q.length <= 300))
                    out.push(`${file}: a question is out of bounds`);
                if (!(typeof a === 'string' && a.length >= 10 && a.length <= 2000))
                    out.push(`${file}: an answer is out of bounds`);
            }
            const categories = new Set(faqs.map((f) => f.category));
            for (const baseline of ['Cómo llegar', 'Qué hacer', 'Cuándo visitar', 'Servicios']) {
                if (!categories.has(baseline))
                    out.push(`${file}: missing baseline category "${baseline}"`);
            }
        }
        return out;
    }
};

/** Coordinates of a destination seed. */
function coordinates(data: Fixture): { readonly lat: unknown; readonly long: unknown } | undefined {
    return (data.location as { coordinates?: { lat?: unknown; long?: unknown } } | undefined)
        ?.coordinates as { lat: unknown; long: unknown } | undefined;
}

/**
 * Bug B6: destination coordinate sanity. Every CITY sits inside the Entre Ríos box (lat
 * -34.0..-30.5, long -59.6..-57.7, which catches a lat/long swap), no two share a point,
 * and eight verified anchors stay within 0.01 degrees of their real town center.
 */
const destinationCoordinates: ScannerRule = {
    id: 'seed-destination-coordinates',
    origin: `${T}/destination-coordinates.test.ts`,
    check: ({ tree }) => {
        const cities = cityDestinations(tree);
        const out: string[] =
            cities.length === 22 ? [] : [`${cities.length} CITY destination(s), expected 22`];
        const seen = new Map<string, string>();
        for (const { file, data } of cities) {
            const c = coordinates(data);
            if (c === undefined) {
                out.push(`${file}: missing location.coordinates`);
                continue;
            }
            const key = `${String(c.lat)},${String(c.long)}`;
            const previous = seen.get(key);
            if (previous) out.push(`${file} == ${previous} (${key})`);
            else seen.set(key, file);
            const lat = Number(c.lat);
            const long = Number(c.long);
            if (
                !(
                    Number.isFinite(lat) &&
                    Number.isFinite(long) &&
                    lat >= -34 &&
                    lat <= -30.5 &&
                    long >= -59.6 &&
                    long <= -57.7
                )
            ) {
                out.push(`${file}: ${key} is not inside the Entre Ríos box`);
            }
        }
        const anchors: readonly [string, number, number][] = [
            ['017-destination-san-justo.json', -32.4458, -58.4353],
            ['007-destination-liebig.json', -32.155, -58.1929],
            ['018-destination-caseros.json', -32.4721, -58.4799],
            ['001-destination-chajari.json', -30.7604, -57.9853],
            ['008-destination-paranacito.json', -33.7164, -58.662],
            ['011-destination-concepcion-del-uruguay.json', -32.4852, -58.232],
            ['002-destination-colon.json', -32.2183, -58.1356],
            ['009-destination-san-jose.json', -32.2123, -58.2191]
        ];
        for (const [file, lat, long] of anchors) {
            const c = coordinates(cities.find((city) => city.file === file)?.data ?? {});
            if (
                !(
                    Math.abs(Number(c?.lat) - lat) <= 0.01 &&
                    Math.abs(Number(c?.long) - long) <= 0.01
                )
            ) {
                out.push(`${file}: not within 0.01 degrees of its verified town center`);
            }
        }
        return out;
    }
};

/** HOS-1641 (V6.9b): listing fixtures carry `publicationStatus`, not the old listing keys. */
const listingFixturesPublicationStatus: ScannerRule = {
    id: 'seed-listing-fixtures-publication-status',
    origin: `${T}/listing-fixtures-publication-status.test.ts`,
    check: ({ tree }) => {
        const accommodations = jsonFiles({ tree, dir: `${DATA}/accommodation`, recursive: true });
        const venues = jsonFiles({ tree, dir: `${DATA}/venue` });
        const out: string[] = [];
        if (accommodations.length !== 104)
            out.push(`accommodation/: ${accommodations.length} fixture(s), expected 104`);
        if (venues.length !== 6) out.push(`venue/: ${venues.length} fixture(s), expected 6`);
        for (const { file, data } of [...accommodations, ...venues]) {
            if (!['PUBLISHED', 'DRAFT'].includes(data.publicationStatus as string))
                out.push(`${file}: no birth publicationStatus`);
            for (const key of ['lifecycleState', 'visibility', 'moderationState'])
                if (key in data) out.push(`${file}: carries the old listing key ${key}`);
        }
        for (const { file, data } of accommodations)
            if (data.publicationStatus !== 'PUBLISHED')
                out.push(`accommodation/${file}: must be PUBLISHED`);
        for (const { file, data } of venues) {
            const expected =
                file === '006-venue-uruguay-bar-el-rinconcito.json' ? 'DRAFT' : 'PUBLISHED';
            if (data.publicationStatus !== expected) out.push(`venue/${file}: must be ${expected}`);
        }
        return out;
    }
};

/**
 * HOS-375: example user fixtures carry an ASCII slug matching the public route pattern
 * (`^[a-z0-9]+(?:[_-][a-z0-9]+)*$`). The `id` field and filenames are deliberately not
 * covered: `id` derives the deterministic UUIDv5 others reference.
 */
const exampleUserSlugAscii: ScannerRule = {
    id: 'seed-example-user-slug-ascii',
    origin: `${T}/example-user-slug-ascii.test.ts`,
    check: ({ tree }) => {
        const users = jsonFiles({ tree, dir: `${DATA}/user/example` });
        const out = [
            ...scanFloor({ label: `${DATA}/user/example`, files: users.map(({ file }) => file) }),
            ...users
                .filter(
                    ({ data }) =>
                        !(
                            typeof data.slug === 'string' &&
                            /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(data.slug)
                        )
                )
                .map(({ file }) => `${file}: slug does not match the public-route pattern`)
        ];
        for (const [file, slug] of [
            ['004-user-ana-rodríguez.json', 'ana-rodriguez'],
            ['002-user-carlos-martínez.json', 'carlos-martinez']
        ]) {
            if (users.find((u) => u.file === file)?.data.slug !== slug)
                out.push(`${file}: slug must be ${slug}`);
        }
        return out;
    }
};

/** A phone number in curated text. */
export const PHONE = /(\+\s?54[\s\d-]{8,}|\b\d{4}[\s-]?\d{6}\b|\b\d{2,4}[\s-]\d{3,4}[\s-]\d{4}\b)/;

/**
 * HOS-2709: a listing's WhatsApp number is readable only by signed-in accounts, so a curated
 * example FAQ prints no phone number in public text. Scans `venue/faqs`, `experiences/faqs`
 * and `experience/faqs` (the last two may be absent); La Parrilla, which has no WhatsApp,
 * promises no WhatsApp button. Owner-typed text cannot be policed in general.
 */
const noPhoneInPublicText: ScannerRule = {
    id: 'seed-no-phone-in-public-text',
    origin: `${T}/example/no-phone-in-public-text.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [
            ...scanFloor({
                label: `${DATA}/venue/faqs`,
                files: tree.walk({ dir: `${DATA}/venue/faqs`, shallow: true })
            })
        ];
        for (const dir of ['venue/faqs', 'experiences/faqs', 'experience/faqs']) {
            const optional = dir !== 'venue/faqs';
            for (const path of tree
                .walk({ dir: `${DATA}/${dir}`, shallow: true, optional })
                .filter((p) => p.endsWith('.json'))) {
                const faqs =
                    (
                        JSON.parse(tree.read(path)) as {
                            faqs?: { question: string; answer: string }[];
                        }
                    ).faqs ?? [];
                for (const faq of faqs)
                    if (PHONE.test(`${faq.question} ${faq.answer}`))
                        out.push(`${path}: prints a phone number`);
            }
        }
        const venue = JSON.parse(
            tree.read(`${DATA}/venue/001-venue-uruguay-la-parrilla-del-puerto.json`)
        ) as { contactInfo?: { whatsapp?: unknown } };
        const first =
            (
                JSON.parse(
                    tree.read(`${DATA}/venue/faqs/001-venueFaq-la-parrilla-del-puerto.json`)
                ) as { faqs: { answer: string }[] }
            ).faqs[0]?.answer ?? '';
        if (venue.contactInfo?.whatsapp !== undefined)
            out.push('la-parrilla-del-puerto: has a WhatsApp now, revisit its FAQ');
        if (/whatsapp/i.test(first) || !first.includes('sección de contacto'))
            out.push(
                'la-parrilla-del-puerto FAQ 1: must point to the contact section, not WhatsApp'
            );
        return out;
    }
};

/** The seed fixture checks over `packages/seed/src/data`. */
export const SEED_FIXTURE_RULES: readonly ScannerRule[] = [
    tagFiles,
    sponsorshipSeeds,
    destinationContentFaqs,
    destinationCoordinates,
    listingFixturesPublicationStatus,
    exampleUserSlugAscii,
    noPhoneInPublicText
];
