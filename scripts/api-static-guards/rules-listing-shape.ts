/**
 * @file rules-listing-shape.ts
 * @description api static guards over what listing routes declare and return: FAQ
 * payload schemas, QR purposes, ungated QR sheets, the premium rich-description pair, the
 * verification badge and the coverage step (HOS-2808 T-7.2). Each rule keeps the header of
 * the vitest file it replaces.
 */

import { type ApiStaticRule, checkText, compareSets, ROUTES, relativeTo } from './core.js';
import { COVERAGE_STEP_INVENTORY } from './coverage-step-inventory.js';
import { VERTICALS } from './rules-listing.js';

/** Entities whose FAQ table carries the channel-visibility columns (HOS-400). */
const ENTITIES_WITH_FLAGS = new Set(['accommodation', 'venue', 'experience']);
const EXPECTED_FAQ_ROUTES = [
    'accommodation/admin/addFaq.ts',
    'accommodation/admin/updateFaq.ts',
    'accommodation/protected/addFaq.ts',
    'accommodation/protected/updateFaq.ts',
    'destination/admin/addFaq.ts',
    'destination/admin/updateFaq.ts',
    'experience/admin/addFaq.ts',
    'experience/admin/updateFaq.ts',
    'experience/protected/addFaq.ts',
    'experience/protected/updateFaq.ts',
    'venue/admin/addFaq.ts',
    'venue/admin/updateFaq.ts',
    'venue/protected/addFaq.ts',
    'venue/protected/updateFaq.ts'
] as const;

/** The `requestBody:` schema a route declares, read from the statement, not the file. */
export function requestBodySchemaOf(source: string): string | null {
    return /^\s*requestBody:\s*([A-Za-z0-9_]+)\s*,?\s*$/m.exec(source)?.[1] ?? null;
}

/**
 * Static guard: every FAQ mutating route declares the `requestBody` schema that matches
 * what its entity's table can actually store (H-119 / H-59).
 *
 * The failure mode was fourteen routes sharing one schema from `common/`, four of which
 * needed a different one. The accommodation, venue and experience FAQ tables carry
 * `is_visible_on_listing` / `is_usable_by_ai`; `destination_faqs` does not. So the first
 * three MUST declare the flag-carrying schemas (or the flags are stripped at the HTTP
 * boundary while the API reports success), and destination MUST NOT (there is no column,
 * and the plain `.strict()` schemas answer 400 naming the key). The discovered set is
 * pinned so a walk that finds nothing cannot pass vacuously.
 *
 * What this guard does NOT verify:
 * - That the service and model actually persist the flags (behaviour, covered by the
 *   `*-faq-channel-visibility.test.ts` suites).
 * - Reorder / remove / list FAQ routes: they carry no FAQ text payload.
 */
const faqPayloadSchema: ApiStaticRule = {
    id: 'faq-payload-schema',
    origin: 'apps/api/test/routes/faq-payload-schema.guard.test.ts',
    check: ({ tree }) => {
        const routes = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('/addFaq.ts') || file.endsWith('/updateFaq.ts'))
            .map((file) => ({
                path: relativeTo({ base: ROUTES, path: file }),
                source: tree.read(file)
            }));
        const violations = compareSets({
            label: 'FAQ mutating routes',
            expected: EXPECTED_FAQ_ROUTES,
            actual: routes.map(({ path }) => path)
        });
        for (const { path, source } of routes) {
            const schema = requestBodySchemaOf(source);
            const flags = ENTITIES_WITH_FLAGS.has(path.split('/')[0] ?? '');
            if (schema === null) violations.push(`${path}: declares no requestBody schema`);
            else if (flags && !schema.startsWith('FaqWithChannelVisibility')) {
                violations.push(
                    `${path}: ${schema} strips isVisibleOnListing / isUsableByAi; use FaqWithChannelVisibility{Create,Update}PayloadSchema`
                );
            } else if (!flags && schema.startsWith('FaqWithChannelVisibility')) {
                violations.push(`${path}: ${schema} accepts flags this entity has no column for`);
            }
        }
        return violations;
    }
};

/** Which code each printed document asks for, by the file (relative to `apps/api/src`). */
const QR_EXPECTED: Readonly<
    Record<string, { readonly entityType: string; readonly purpose: string }>
> = {
    'routes/venue/protected/brochure.ts': { entityType: 'VENUE', purpose: 'BROCHURE' },
    'routes/experience/protected/brochure.ts': { entityType: 'EXPERIENCE', purpose: 'BROCHURE' },
    'routes/experience/protected/certificates.ts': {
        entityType: 'EXPERIENCE',
        purpose: 'CERTIFICATE'
    },
    'routes/accommodation/protected/qrSheet.ts': {
        entityType: 'ACCOMMODATION',
        purpose: 'LISTING'
    },
    'routes/venue/protected/qrSheet.ts': { entityType: 'VENUE', purpose: 'LISTING' },
    'routes/experience/protected/qrSheet.ts': { entityType: 'EXPERIENCE', purpose: 'LISTING' },
    'routes/accommodation/protected/qrCode.ts': { entityType: 'ACCOMMODATION', purpose: 'LISTING' },
    'routes/venue/protected/qrCode.ts': { entityType: 'VENUE', purpose: 'LISTING' },
    'routes/experience/protected/qrCode.ts': { entityType: 'EXPERIENCE', purpose: 'LISTING' }
};
const QR_CALL = 'resolveEntityQrScanUrl(';

/**
 * Every printed document asks for ITS OWN code (HOS-1129).
 *
 * `(entityType, entityId, purpose)` is the lookup key of `qr_codes`. Get the `purpose`
 * wrong at a call site and nothing anywhere fails: the route returns 200, the PDF renders,
 * the symbol scans, it just resolves to the OTHER document's destination, on paper,
 * permanently. Measured: flipping the certificate route's `CERTIFICATE` to `BROCHURE` left
 * all 17 tests covering that route green. So the pair is asserted, through an inventory,
 * so that a new call site fails here until somebody declares which code it asks for.
 * Since HOS-982 the `qrCode.ts` twins return the SAME code as their `qrSheet.ts`, which is
 * why they are in the inventory too.
 */
const entityQrPurpose: ApiStaticRule = {
    id: 'entity-qr-purpose',
    origin: 'apps/api/test/utils/entity-qr-purpose.guard.test.ts',
    check: ({ tree }) => {
        const base = 'apps/api/src';
        const callers = tree
            .walk({ dir: base })
            .filter((file) => file.endsWith('.ts'))
            .map((file) => relativeTo({ base, path: file }))
            .filter(
                (file) =>
                    file !== 'utils/entity-qr.ts' && tree.read(`${base}/${file}`).includes(QR_CALL)
            );
        const violations = compareSets({
            label: `${QR_CALL} callers`,
            expected: Object.keys(QR_EXPECTED),
            actual: callers
        });
        for (const [file, expected] of Object.entries(QR_EXPECTED)) {
            if (!tree.exists(`${base}/${file}`)) continue;
            const source = tree.read(`${base}/${file}`);
            const start = source.indexOf(QR_CALL);
            const end = start === -1 ? -1 : source.indexOf('});', start);
            if (end === -1) {
                violations.push(`${file}: no terminated ${QR_CALL} call`);
                continue;
            }
            violations.push(
                ...checkText({
                    label: `${file} (${QR_CALL} arguments)`,
                    text: source.slice(start, end),
                    present: [
                        `entityType: EntityTypeEnum.${expected.entityType}`,
                        `purpose: QrCodePurposeEnum.${expected.purpose}`
                    ]
                })
            );
        }
        return violations;
    }
};

/**
 * Freezes the owner decision that a listing's QR is UNGATED, in all three verticals and on
 * both surfaces that hand it over (HOS-982): the printable sheet (`qrSheet.ts`) and the
 * dashboard image (`qrCode.ts`).
 *
 * The six routes sit beside two documents that ARE gated and were written by copying
 * them, so "consistency" would add `requireEntitlement` here and nothing would go red.
 * The decision (2026-09-07) is that a QR taped to a door brings people to the platform.
 * Each route still refuses a listing that is not PUBLISHED, decides publicity by the
 * publication state alone (V6.9b, HOS-1641), and mints through the central QR point with
 * `LISTING`, never through the raw encoder package.
 *
 * Its limit, said out loud: a gate added through a helper that spells neither
 * `requireEntitlement` nor `EntitlementKey` walks past this. Comments are removed first,
 * and line comments only when they start a line, so a `//` inside a URL survives.
 */
const listingQrSheetNoEntitlementGate: ApiStaticRule = {
    id: 'listing-qr-sheet-no-entitlement-gate',
    origin: 'apps/api/test/static-guards/listing-qr-sheet-no-entitlement-gate.guard.test.ts',
    check: ({ tree }) =>
        VERTICALS.flatMap((vertical) =>
            ['qrSheet.ts', 'qrCode.ts'].map((name) => `${ROUTES}/${vertical}/protected/${name}`)
        ).flatMap((file) => {
            const raw = tree.read(file);
            const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
            return [
                ...(raw.length > 500 ? [] : [`${file}: route is empty`]),
                ...checkText({
                    label: file,
                    text: code,
                    present: [
                        'PublicationStatusEnum.PUBLISHED',
                        'entityNotFoundError',
                        'resolveEntityQrScanUrl',
                        'QrCodePurposeEnum.LISTING'
                    ],
                    absent: [
                        'requireEntitlement',
                        'EntitlementKey',
                        'LifecycleStatusEnum',
                        'VisibilityEnum',
                        /from\s+['"`]qrcode/
                    ]
                })
            ];
        })
};

/** Source with string literals and comments blanked out, strings first, line-bounded. */
export function blankStringsAndComments(source: string): string {
    return source
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ');
}

/** Whether the file CALLS the strip helper on a returned value. */
export function usesStripHelper(source: string): boolean {
    return (
        /return\s+stripRichDescriptionFields\(/.test(source) ||
        /\.map\(stripRichDescriptionFields\)/.test(source)
    );
}

const RICH_KNOWN_ROUTES = [
    'accommodation/protected/create.ts',
    'accommodation/protected/createDraft.ts',
    'accommodation/protected/getById.ts',
    'accommodation/protected/list.ts',
    'accommodation/protected/patch.ts',
    'accommodation/protected/publish.ts',
    'accommodation/protected/unpublish.ts',
    'accommodation/protected/update.ts'
] as const;

/**
 * BETA-199 / HOS-317: static guard over the premium rich-description pair.
 *
 * `AccommodationProtectedSchema` declares `richDescription` + `richDescriptionI18n`, and
 * `stripWithSchema` removes only UNDECLARED keys, so every route on that schema emits the
 * pair unless it drops it. The contract: ONLY `accommodation/protected/getById` emits the
 * pair, after resolving the owning host's entitlements; every other route responding with
 * this schema drops it unconditionally. Scope is the WHOLE `apps/api/src/routes` tree.
 * The nested-embed axis is pinned by
 * the `accommodation-nested-embed` rule of `pnpm check:package-scanners`.
 *
 * Strings are blanked BEFORE comments and both patterns are line-bounded: blanking
 * comments first truncates `'https://…'` at the `//` and swallows code after it, which
 * would silently drop a route out of discovery. Every discovered route must survive the
 * blanking with its `responseSchema` intact.
 */
const richDescriptionStrip: ApiStaticRule = {
    id: 'rich-description-strip',
    origin: 'apps/api/test/routes/rich-description-strip.guard.test.ts',
    check: ({ tree }) => {
        const RESPONDS = /responseSchema:\s*AccommodationProtectedSchema\b/;
        const files = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
        const routes = files
            .map((file) => ({
                name: relativeTo({ base: ROUTES, path: file }),
                source: blankStringsAndComments(tree.read(file))
            }))
            .filter(({ source }) => RESPONDS.test(source));
        const names = routes.map(({ name }) => name);
        const rawMatches = files.filter((file) => RESPONDS.test(tree.read(file))).length;
        return [
            ...RICH_KNOWN_ROUTES.filter((known) => !names.includes(known)).map(
                (known) =>
                    `${known}: not discovered as responding with AccommodationProtectedSchema`
            ),
            ...(routes.length === rawMatches
                ? []
                : [`blanking dropped ${rawMatches - routes.length} route(s) out of discovery`]),
            ...routes
                .filter(
                    ({ name, source }) =>
                        name !== 'accommodation/protected/getById.ts' && !usesStripHelper(source)
                )
                .map(
                    ({ name }) =>
                        `${name}: responds with AccommodationProtectedSchema without stripRichDescriptionFields`
                )
        ];
    }
};

/** Source with string and template literals, then comments, blanked out. */
export function executableSource(source: string): string {
    return source
        .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/`(?:[^`\\]|\\.)*`/g, '``')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/[^\n]*/g, ' ');
}

/** Whether the source applies the owner-grant projection. */
export function appliesOwnerGrantFilter(source: string): boolean {
    return (
        /\bprojectPublicAccommodations\s*\(/.test(source) ||
        /\bprojectPublicAccommodationPage\s*\(/.test(source)
    );
}

const BADGE_KNOWN_ROUTES = [
    'accommodation/public/getByDestination.ts',
    'accommodation/public/getById.ts',
    'accommodation/public/getBySlug.ts',
    'accommodation/public/getTopRatedByDestination.ts',
    'accommodation/public/list.ts',
    'accommodation/public/similar.ts',
    'destination/public/getAccommodations.ts',
    'feature/public/getAccommodationsByFeature.ts',
    'user/public/getAccommodations.ts'
] as const;

/**
 * Every public route applies owner-scoped grants before returning paid fields, including
 * the verification badge. This scans route definitions so a newly added endpoint cannot
 * accidentally return the database value through `AccommodationPublicSchema`, or
 * through `AccommodationPublicListItemSchema` and `AccommodationPublicDetailSchema`,
 * which extend it (HOS-55). Only executable owner-grant filtering counts: not
 * comments, strings or imports.
 */
const isVerifiedBadgeGate: ApiStaticRule = {
    id: 'isverified-badge-gate',
    origin: 'apps/api/test/routes/isverified-badge-gate.guard.test.ts',
    check: ({ tree }) => {
        const routes = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
            .map((file) => ({
                name: relativeTo({ base: ROUTES, path: file }),
                source: executableSource(tree.read(file))
            }))
            .filter(({ source }) =>
                /\bAccommodationPublic(?:ListItem|Detail)?Schema\b/.test(source)
            );
        const names = routes.map(({ name }) => name);
        return [
            ...BADGE_KNOWN_ROUTES.filter((known) => !names.includes(known)).map(
                (known) => `${known}: not discovered as returning AccommodationPublicSchema`
            ),
            ...routes
                .filter(({ source }) => !appliesOwnerGrantFilter(source))
                .map(
                    ({ name }) =>
                        `${name}: returns AccommodationPublicSchema without the owner-grant projection`
                )
        ];
    }
};

const HAS_WRITE_METHOD = /method:\s*'(?:post|put|patch|delete)'/;
const ACCESS_OPERATION =
    /^\s*listingAccess:\s*\{[^}]*operation:\s*'(CREATE|EDIT|PUBLISH|UNPUBLISH|DELETE|REACTIVATE)'/m;

/**
 * Freeze every vertical write route and its coverage-step decision (AC:V5:9, TEST:V5:10).
 * The resolver keeps section step 4b before coverage step 5; the discovered write routes
 * of the three verticals are exactly the frozen 168; the `listingAccess` matcher is
 * instrumented on a known route; and each route declares its frozen operation or is
 * exempt with a reason and declares none.
 */
const coverageStepCoverage: ApiStaticRule = {
    id: 'coverage-step-coverage',
    origin: 'apps/api/test/routes/coverage-step-coverage.guard.test.ts',
    check: ({ tree }) => {
        const resolverFile = 'packages/verticals/src/authorization/resolve-listing-access.ts';
        const resolver = tree.read(resolverFile);
        const sectionGate = resolver.indexOf("evaluatedSteps.push('4b')");
        const coverageGate = resolver.indexOf('OPERATION_PASSES_STEP5[args.operation]');
        const violations =
            sectionGate > -1 && coverageGate > sectionGate
                ? []
                : [`${resolverFile}: step 4b must come before coverage step 5`];
        const actual = VERTICALS.flatMap((vertical) => tree.walk({ dir: `${ROUTES}/${vertical}` }))
            .filter((file) => file.endsWith('.ts') && !file.endsWith('/index.ts'))
            .filter((file) => HAS_WRITE_METHOD.test(tree.read(file)))
            .map((file) => relativeTo({ base: ROUTES, path: file }));
        violations.push(
            ...compareSets({
                label: 'vertical write routes',
                expected: Object.keys(COVERAGE_STEP_INVENTORY),
                actual
            })
        );
        // HOS-3066: venue|experience protected/videoUploads.ts (EDIT) and admin/videoModeration.ts (exempt).
        // HOS-3048: venue|experience admin/verify.ts (exempt, as accommodation's).
        // HOS-3128: venue|experience protected/compare.ts (exempt, tourist read POST).
        // HOS-3048: reputation uses shared factories outside the vertical directories; no new files in this inventory.
        // HOS-2275: venue protected/putReservationSettings.ts and reservationTransitions.ts (both EDIT).
        // HOS-2278: venue protected/putBirthdayBenefit.ts and deleteBirthdayBenefit.ts (both EDIT).
        // HOS-2269: venue protected/suspendEvent.ts and resumeEvent.ts (both EDIT).
        // HOS-1040: +1 (experience/protected/reservations.ts).
        // HOS-4471: accommodation protected/units/unitGroupMedia.ts (EDIT).
        // HOS-4473: accommodation protected/units/commonAreas.ts (EDIT).
        // HOS-4474: accommodation protected/units/family.ts (EDIT).
        // HOS-4088: accommodation protected/units/calendarConnectIcal.ts and calendarSync.ts (both EDIT).
        // HOS-4098: accommodation protected/units/calendarGoogle.ts (EDIT).
        // HOS-4475: accommodation protected/units/deleteUnits.ts (EDIT).
        // HOS-4054: accommodation admin/conversions.ts and protected/units/conversion.ts (both exempt).
        // HOS-4051: accommodation admin/units/{commonAreas,unitGroups,unitMedia,unitOccupancy,units}.ts (all EDIT).
        if (Object.keys(COVERAGE_STEP_INVENTORY).length !== 191)
            violations.push('the frozen inventory must hold 191 routes');
        if (
            ACCESS_OPERATION.exec(tree.read(`${ROUTES}/accommodation/admin/addFaq.ts`))?.[1] !==
            'EDIT'
        ) {
            violations.push(
                'the listingAccess matcher no longer reads accommodation/admin/addFaq.ts as EDIT'
            );
        }
        for (const [file, expected] of Object.entries(COVERAGE_STEP_INVENTORY)) {
            if (!tree.exists(`${ROUTES}/${file}`)) continue;
            const operation = ACCESS_OPERATION.exec(tree.read(`${ROUTES}/${file}`))?.[1];
            if ('operation' in expected && operation !== expected.operation) {
                violations.push(
                    `${file}: declares ${String(operation)}, frozen as ${expected.operation}`
                );
            }
            if ('exempt' in expected && (expected.exempt.length === 0 || operation !== undefined)) {
                violations.push(`${file}: is exempt but declares ${String(operation)}`);
            }
        }
        return violations;
    }
};

/** The listing-shape rules, in report order. */
export const LISTING_SHAPE_RULES: readonly ApiStaticRule[] = [
    faqPayloadSchema,
    entityQrPurpose,
    listingQrSheetNoEntitlementGate,
    richDescriptionStrip,
    isVerifiedBadgeGate,
    coverageStepCoverage
];
