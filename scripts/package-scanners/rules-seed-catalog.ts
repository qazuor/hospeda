/**
 * @file rules-seed-catalog.ts
 * @description The seed catalog and wiring checks of `check:package-scanners` (HOS-2808
 * T-7.4): catalog rows that must agree with the required manifest, the locale files and
 * their data-migration counterpart, the data-migration directory identity, and the seed
 * orchestrator and day-1 doc wiring. Each rule keeps the header of the file it replaces.
 */

import type { ScannerRule, SourceTree } from './core.js';

const SEED = 'packages/seed/src';
const T = 'packages/seed/test';
const LOCALES = 'packages/i18n/src/locales';

/** One catalog row pinned by a guard. */
interface CatalogItem {
    readonly kind: 'amenity' | 'feature';
    readonly slug: string;
    readonly file: string;
}

/** The parsed `manifest-required.json`. */
function manifest(tree: SourceTree): {
    readonly amenities: readonly string[];
    readonly features: readonly string[];
} {
    return JSON.parse(tree.read(`${SEED}/manifest-required.json`)) as {
        amenities: string[];
        features: string[];
    };
}

/** A catalog fixture. */
function fixture(args: {
    readonly tree: SourceTree;
    readonly item: CatalogItem;
}): Record<string, unknown> {
    return JSON.parse(args.tree.read(`${SEED}/data/${args.item.kind}/${args.item.file}`)) as Record<
        string,
        unknown
    >;
}

/**
 * The shared checks of a pinned catalog list: the file declares that slug, it is in the
 * required manifest, it has a real (non-slug) label in es/en/pt, and the named
 * data-migration counterpart names its file.
 */
function catalogChecks(args: {
    readonly tree: SourceTree;
    readonly items: readonly CatalogItem[];
    /** The data-migration counterpart, by its unique `NNNN-hos-N-` file name prefix. */
    readonly migration: string;
    readonly migrationNames: readonly string[];
}): string[] {
    const { tree } = args;
    const m = manifest(tree);
    const out: string[] = [];
    const names = Object.fromEntries(
        ['es', 'en', 'pt'].map((locale) => [
            locale,
            JSON.parse(tree.read(`${LOCALES}/${locale}/accommodations.json`)) as Record<
                string,
                Record<string, string> | undefined
            >
        ])
    );
    for (const item of args.items) {
        if (fixture({ tree, item }).slug !== item.slug)
            out.push(`${item.file}: must declare slug ${item.slug}`);
        if (!(item.kind === 'amenity' ? m.amenities : m.features).includes(item.file))
            out.push(`${item.file}: not in the required manifest`);
        for (const locale of ['es', 'en', 'pt']) {
            const label =
                names[locale]?.[item.kind === 'amenity' ? 'amenityNames' : 'featureNames']?.[
                    item.slug
                ];
            if (!label || label === item.slug)
                out.push(`${locale}: no real label for ${item.slug}`);
        }
    }
    const dir = `${SEED}/data-migrations`;
    const matches = tree
        .walk({ dir, shallow: true })
        .filter((path) => path.startsWith(`${dir}/${args.migration}`) && path.endsWith('.ts'));
    if (matches.length !== 1)
        return [
            ...out,
            `${dir}/${args.migration}*.ts: ${matches.length} file(s), expected exactly 1`
        ];
    const migration = tree.read(matches[0] ?? '');
    for (const file of args.migrationNames)
        if (!migration.includes(file)) out.push(`${matches[0]}: must name ${file}`);
    return out;
}

/** Venue-scoped and ACTIVE (the HOS-1054 / HOS-1073 contract). */
function venueActive(args: {
    readonly tree: SourceTree;
    readonly items: readonly CatalogItem[];
}): string[] {
    return args.items.flatMap((item) => {
        const data = fixture({ tree: args.tree, item });
        return [
            ...(Array.isArray(data.applicableVerticals) &&
            data.applicableVerticals.includes('venue')
                ? []
                : [`${item.file}: not scoped to venue`]),
            ...(data.lifecycleState === 'ACTIVE' ? [] : [`${item.file}: not ACTIVE`])
        ];
    });
}

const APTOS: readonly CatalogItem[] = [
    { kind: 'feature', slug: 'gluten_free_options', file: '081-feature-gluten_free_options.json' },
    { kind: 'feature', slug: 'vegan_options', file: '082-feature-vegan_options.json' },
    { kind: 'feature', slug: 'vegetarian_options', file: '083-feature-vegetarian_options.json' },
    {
        kind: 'feature',
        slug: 'lactose_free_options',
        file: '097-feature-lactose_free_options.json'
    },
    { kind: 'feature', slug: 'nut_free_options', file: '098-feature-nut_free_options.json' }
];

/**
 * HOS-1054: the aptos of a venue carta are catalog rows (no column, enum or entitlement):
 * five venue-scoped ACTIVE features whose slug is also their i18n key. A fixed list, so
 * removing one is a deliberate edit. 0076 names the two new rows.
 */
const venueAllergenFeatures: ScannerRule = {
    id: 'seed-venue-allergen-features',
    origin: `${T}/venue-allergen-features.test.ts`,
    check: ({ tree }) => [
        ...venueActive({ tree, items: APTOS }),
        ...catalogChecks({
            tree,
            items: APTOS,
            migration: '0076-hos-1054-',
            migrationNames: [
                '097-feature-lactose_free_options.json',
                '098-feature-nut_free_options.json'
            ]
        })
    ]
};

const CUISINES: readonly CatalogItem[] = [
    ['argentine_cuisine', '099'],
    ['river_cuisine', '100'],
    ['italian_cuisine', '101'],
    ['peruvian_cuisine', '102'],
    ['international_cuisine', '103'],
    ['asian_cuisine', '104'],
    ['mediterranean_cuisine', '105'],
    ['fusion_cuisine', '106']
].map(([slug, n]) => ({ kind: 'feature', slug: slug ?? '', file: `${n}-feature-${slug}.json` }));

/** HOS-1073: a venue's cuisine style is eight venue-scoped ACTIVE feature rows; 0078 names all eight. */
const venueCuisineFeatures: ScannerRule = {
    id: 'seed-venue-cuisine-features',
    origin: `${T}/venue-cuisine-features.test.ts`,
    check: ({ tree }) => [
        ...venueActive({ tree, items: CUISINES }),
        ...catalogChecks({
            tree,
            items: CUISINES,
            migration: '0078-hos-1073-',
            migrationNames: CUISINES.map((c) => c.file)
        })
    ]
};

const NIGHT: readonly CatalogItem[] = [
    { kind: 'amenity', slug: 'dance_floor', file: '111-amenity-entertainment-dance-floor.json' },
    { kind: 'amenity', slug: 'vip_area', file: '112-amenity-services-vip-area.json' },
    { kind: 'amenity', slug: 'cloakroom', file: '113-amenity-services-cloakroom.json' },
    { kind: 'feature', slug: 'dj_sets', file: '107-feature-dj_sets.json' },
    { kind: 'feature', slug: 'karaoke', file: '108-feature-karaoke.json' }
];

/**
 * HOS-1867: the night-life items are catalog rows applying to the venue vertical ONLY; the
 * two features are ACTIVE and filed under ACTIVITIES; every icon is a key of `WEB_ICON_MAP`
 * (read as text, so an import alone cannot satisfy it); 0135 names all five; no slug
 * collides with the other catalog.
 */
const venueNightCatalogItems: ScannerRule = {
    id: 'seed-venue-night-catalog-items',
    origin: `${T}/venue-night-catalog-items.test.ts`,
    check: ({ tree }) => {
        const source = tree.read('apps/web/src/lib/icon-map.ts');
        const start = source.indexOf('export const WEB_ICON_MAP');
        const end = source.indexOf('\n};', start);
        if (start === -1 || end === -1)
            return ['apps/web/src/lib/icon-map.ts: WEB_ICON_MAP not found'];
        const body = source.slice(start, end);
        const slugs = (kind: string): Set<string> =>
            new Set(
                tree
                    .walk({ dir: `${SEED}/data/${kind}`, shallow: true })
                    .filter((p) => p.endsWith('.json'))
                    .map((p) => (JSON.parse(tree.read(p)) as { slug: string }).slug)
            );
        const catalogs = { amenity: slugs('amenity'), feature: slugs('feature') };
        const out: string[] = catalogChecks({
            tree,
            items: NIGHT,
            migration: '0135-hos1867-',
            migrationNames: NIGHT.map((n) => n.file)
        });
        for (const item of NIGHT) {
            const data = fixture({ tree, item });
            if (JSON.stringify(data.applicableVerticals) !== JSON.stringify(['venue']))
                out.push(`${item.file}: must apply to venue only`);
            if (item.kind === 'feature' && data.lifecycleState !== 'ACTIVE')
                out.push(`${item.file}: not ACTIVE`);
            if (item.kind === 'feature' && data.category !== 'ACTIVITIES')
                out.push(`${item.file}: not filed under ACTIVITIES`);
            const icon = data.icon;
            if (
                typeof icon !== 'string' ||
                icon === '' ||
                !new RegExp(`^\\s{4}${icon},?\\s*$`, 'm').test(body)
            )
                out.push(`${item.file}: icon ${String(icon)} is not a WEB_ICON_MAP key`);
            if (catalogs[item.kind === 'amenity' ? 'feature' : 'amenity'].has(item.slug))
                out.push(`${item.slug}: also used by the other catalog`);
        }
        return out;
    }
};

/** Laura Vega's editorial bio is the same in the fresh seed and the guarded backfill (0199). */
const lauraVegaBio: ScannerRule = {
    id: 'seed-laura-vega-editorial-bio',
    origin: `${T}/laura-vega-editorial-bio.test.ts`,
    check: ({ tree }) => {
        const name = '0199-hos2654-laura-vega-editorial-bio';
        const migration = tree.read(`${SEED}/data-migrations/${name}.ts`);
        const bio =
            (
                JSON.parse(tree.read(`${SEED}/data/user/example/006-user-laura-vega.json`)) as {
                    profile?: { bio?: string };
                }
            ).profile?.bio ?? '';
        return [
            ...(migration.includes(`name: '${name}'`)
                ? []
                : [`${name}: meta.name must match the file`]),
            ...(bio.includes('termas de Federación')
                ? []
                : ['006-user-laura-vega.json: bio must mention termas de Federación']),
            ...(bio !== '' && migration.includes(bio)
                ? []
                : [`${name}: must carry the fixture bio verbatim`]),
            ...(migration.includes("eq(users.slug, 'laura-vega')")
                ? []
                : [`${name}: must target users.slug laura-vega`]),
            // biome-ignore lint/suspicious/noTemplateCurlyInString: the migration's own sql`` placeholder, matched as text
            ...(migration.includes("->>'bio' = ${oldBio}")
                ? []
                : [`${name}: must guard on the old bio`])
        ];
    }
};

/**
 * The REAL `src/data-migrations/` directory: every migration has a unique 4-digit prefix and
 * declares `name: '<filename stem>'`. Source-level on purpose (importing a migration pulls in
 * the DB layer). Blind spot: a pull request builds the MERGE ref, so a duplicate can exist only
 * there; verify a renumber against the merge, not the branch.
 */
const realDirectoryIdentity: ScannerRule = {
    id: 'seed-data-migrations-identity',
    origin: `${T}/data-migrations/real-directory-identity.guard.test.ts`,
    check: ({ tree }) => {
        const dir = `${SEED}/data-migrations`;
        const files = tree
            .walk({ dir, shallow: true })
            .map((p) => p.slice(dir.length + 1))
            .filter((name) => /^(\d{4})-.+\.(?:ts|js)$/.test(name))
            .sort();
        const out: string[] = files.length > 0 ? [] : [`${dir}: no migration file found`];
        const byPrefix = new Map<string, string[]>();
        for (const file of files)
            byPrefix.set(file.slice(0, 4), [...(byPrefix.get(file.slice(0, 4)) ?? []), file]);
        for (const [prefix, group] of byPrefix)
            if (group.length > 1)
                out.push(
                    `${prefix}: ${group.join(', ')} share a prefix; renumber the newer one(s)`
                );
        for (const file of files) {
            if (
                !tree.read(`${dir}/${file}`).includes(`name: '${file.replace(/\.(?:ts|js)$/, '')}'`)
            )
                out.push(`${file}: meta.name differs from the filename stem`);
        }
        return out;
    }
};

/**
 * HOS-142 AC-4: `docs/deployment/first-time-setup.md` Phase 4 seeds the POI catalog on a
 * fresh production DB: the day-1 command carries `--poi-catalog` and `--exclude=users`, never
 * `--example` or `--reset`, and the flag is documented.
 */
const firstTimeSetupDoc: ScannerRule = {
    id: 'seed-first-time-setup-doc',
    origin: `${T}/first-time-setup-doc.test.ts`,
    check: ({ tree }) => {
        const file = 'docs/deployment/first-time-setup.md';
        const doc = tree.read(file);
        const command = doc.match(
            /pnpm --filter @repo\/seed seed [^\n`]*--exclude=users[^\n`]*/
        )?.[0];
        return [
            ...(/pnpm --filter @repo\/seed seed --required --poi-catalog --exclude=users/.test(doc)
                ? []
                : [`${file}: the day-1 command must include --poi-catalog`]),
            ...(command === undefined ? [`${file}: no --exclude=users bootstrap command`] : []),
            ...(command !== undefined && /--example|--reset/.test(command)
                ? [`${file}: the day-1 command must not use --example or --reset`]
                : []),
            ...(/\*\*`--poi-catalog`\*\*/.test(doc)
                ? []
                : [`${file}: --poi-catalog is not documented in the flags notes`])
        ];
    }
};

/**
 * HOS-113 T-025: the required-seed orchestrator imports `seedPointsOfInterest`, calls it
 * after `seedAttractions` and BEFORE `seedDestinations`, whose relation builder resolves POI
 * seed ids through the id mapper (after destinations, it would silently link nothing).
 */
const poiOrchestration: ScannerRule = {
    id: 'seed-poi-orchestration',
    origin: `${T}/required/pointsOfInterest.orchestration.test.ts`,
    check: ({ tree }) => {
        const file = `${SEED}/required/index.ts`;
        const source = tree.read(file);
        const poi = source.indexOf('seedPointsOfInterest(context)');
        const destinations = source.indexOf('seedDestinations(context)');
        const attractions = source.indexOf('seedAttractions(context)');
        return [
            ...(/import\s*\{\s*seedPointsOfInterest\s*\}\s*from\s*['"]\.\/pointsOfInterest\.seed\.js['"]/.test(
                source
            )
                ? []
                : [`${file}: must import seedPointsOfInterest`]),
            ...(poi > -1 && destinations > -1 && poi < destinations
                ? []
                : [
                      `${file}: seedPointsOfInterest(context) must run before seedDestinations(context)`
                  ]),
            ...(attractions > -1 && poi > -1 && attractions < poi
                ? []
                : [
                      `${file}: seedPointsOfInterest(context) must run after seedAttractions(context)`
                  ])
        ];
    }
};

/** Parses the `WEIGHT_BY_CATEGORY` table out of data-migration 0032. */
export function parseWeightTable(source: string): Record<string, number> {
    const block = source.match(
        /const WEIGHT_BY_CATEGORY: Readonly<Record<string, number>> = \{([\s\S]*?)\n\};/
    );
    if (!block?.[1]) throw new Error('Could not locate WEIGHT_BY_CATEGORY in 0032');
    const table: Record<string, number> = {};
    for (const [, slug, weight] of block[1].matchAll(/^\s*(\w+):\s*(\d+),?\s*$/gm))
        table[slug ?? ''] = Number(weight);
    return table;
}

/** The 12 HOS-113 legacy POIs carry no categories; their primary category mirrors 0032. */
const LEGACY_PRIMARY: Readonly<Record<string, string>> = {
    autodromo_concepcion_del_uruguay: 'sports_venue',
    balneario_itape: 'beach',
    basilica_inmaculada_concepcion: 'monument',
    complejo_termal_concordia: 'thermal_complex',
    isla_del_puerto: 'natural_area',
    mirador_costanera: 'viewpoint',
    palacio_san_jose: 'museum',
    parque_nacional_el_palmar: 'natural_area',
    parque_unzue: 'park',
    playa_banco_pelay: 'beach',
    plaza_francisco_ramirez: 'square',
    termas_de_federacion: 'thermal_complex'
};

/**
 * Dual-write guard for the POI tourism weights: every fixture's `displayWeight` is the
 * weight its primary category maps to in data-migration 0032's own table (read from the
 * file, not copied), and `isFeatured` is `displayWeight >= 100`. The table has at least 38
 * rows, services rank below museums, and the region-defining draws stay at 100.
 */
const poiTourismWeights: ScannerRule = {
    id: 'seed-poi-tourism-weights',
    origin: `${T}/poi-tourism-weights.test.ts`,
    check: ({ tree }) => {
        const table = parseWeightTable(
            tree.read(`${SEED}/data-migrations/0032-poi-tourism-display-weights.ts`)
        );
        const dir = `${SEED}/data/pointOfInterest`;
        const fixtures = tree
            .walk({ dir, shallow: true })
            .filter((p) => p.endsWith('.json'))
            .map(
                (p) =>
                    JSON.parse(tree.read(p)) as {
                        slug: string;
                        displayWeight: number;
                        isFeatured: boolean;
                        categories?: { slug: string; isPrimary?: boolean }[];
                    }
            );
        const out: string[] = [];
        if (Object.keys(table).length < 38 || table.museum !== 100 || table.health !== 25)
            out.push(
                '0032: WEIGHT_BY_CATEGORY is incomplete or changed (museum 100, health 25, >= 38 rows)'
            );
        if (fixtures.length <= 800)
            out.push(`${dir}: ${fixtures.length} fixture(s), expected > 800`);
        for (const f of fixtures) {
            const category = f.categories?.find((c) => c.isPrimary)?.slug ?? LEGACY_PRIMARY[f.slug];
            if (category === undefined) {
                out.push(`${f.slug}: no primary category`);
                continue;
            }
            const expected = table[category];
            if (expected !== undefined && f.displayWeight !== expected)
                out.push(`${f.slug}: ${category} => expected ${expected}, got ${f.displayWeight}`);
            if (f.isFeatured !== f.displayWeight >= 100)
                out.push(`${f.slug}: w=${f.displayWeight} f=${f.isFeatured}`);
        }
        const museum = table.museum ?? 0;
        for (const service of ['health', 'services', 'government', 'transport', 'square']) {
            if (!((table[service] ?? Number.POSITIVE_INFINITY) < museum))
                out.push(`0032: ${service} must rank below museum`);
        }
        for (const slug of ['thermal_complex', 'beach', 'natural_area', 'museum'])
            if (table[slug] !== 100) out.push(`0032: ${slug} must stay at 100`);
        return out;
    }
};

/** The seed catalog and wiring checks. */
export const SEED_CATALOG_RULES: readonly ScannerRule[] = [
    venueAllergenFeatures,
    venueCuisineFeatures,
    venueNightCatalogItems,
    lauraVegaBio,
    realDirectoryIdentity,
    firstTimeSetupDoc,
    poiOrchestration,
    poiTourismWeights
];
