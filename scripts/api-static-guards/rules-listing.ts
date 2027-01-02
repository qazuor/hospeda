/**
 * @file rules-listing.ts
 * @description api static guards over listing routes: moderation, content edits, FAQs,
 * media and QR codes (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it
 * replaces.
 */

import {
    type ApiStaticRule,
    checkFile,
    compareSets,
    ROUTES,
    relativeTo,
    type SourceTree,
    scanFloor,
    stripCommentLines,
    stripCommentsKeepUrls
} from './core.js';

/** The three listing verticals. */
export const VERTICALS = ['accommodation', 'venue', 'experience'] as const;

/**
 * TEST:V6:12 listing moderation permission guard: the moderation routes use
 * `LISTING_MODERATE` and never a vertical moderation permission, and Partner presence
 * moderation stays outside the listing levels.
 */
const listingModerationPermission: ApiStaticRule = {
    id: 'listing-moderation-permission',
    origin: 'apps/api/test/routes/listing-moderation-permission.guard.test.ts',
    check: ({ tree }) => [
        ...[
            'accommodation/admin/moderate.ts',
            'venue/admin/moderate.ts',
            'experience/admin/moderate.ts',
            'accommodation/admin/moderation-state.ts',
            'venue/admin/moderation-state.ts',
            'experience/admin/moderation-state.ts',
            'listing-fix-requests/admin/index.ts'
        ].flatMap((route) =>
            checkFile({
                tree,
                file: `${ROUTES}/${route}`,
                present: [/\bLISTING_MODERATE\b/],
                absent: [/\b(?:ACCOMMODATION|VENUE|EXPERIENCE)_MODERATION_CHANGE\b/]
            })
        ),
        ...partnerModerationViolations(tree)
    ]
};

/** The partners half of `listing-moderation-permission`: no listing moderation schema. */
function partnerModerationViolations(tree: SourceTree): readonly string[] {
    const dir = `${ROUTES}/partners`;
    const files = tree.walk({ dir }).filter((file) => file.endsWith('.ts'));
    return [
        ...scanFloor({ label: dir, files }),
        ...files
            .filter((file) => /\bListingModerationActionSchema\b/.test(tree.read(file)))
            .map(
                (file) =>
                    `${file}: Partner presence moderation must not use ListingModerationActionSchema`
            )
    ];
}

/** The `PublicationStatusEnum` members of a literal array or object key. */
function statusMembers(args: {
    readonly source: string;
    readonly pattern: RegExp;
    readonly what: string;
}): string[] {
    const match = args.source.match(args.pattern);
    if (!match) throw new Error(`Could not find ${args.what}`);
    return [...(match[1] ?? '').matchAll(/PublicationStatusEnum\.([A-Z_]+)/g)]
        .map((entry) => entry[1] ?? '')
        .sort();
}

/**
 * TEST:1760:6b listing action parity: the admin edit and purge action state lists stay in
 * parity with the API admission (`OWNER_ADMITTING_STATES.EDIT` / `.DELETE`).
 */
const listingAdminActionParity: ApiStaticRule = {
    id: 'listing-admin-action-parity',
    origin: 'apps/api/test/routes/listing-admin-action-parity.guard.test.ts',
    check: ({ tree }) => {
        const actions = tree.read(
            'apps/admin/src/features/listing/config/listing-moderation-actions.ts'
        );
        const verticals = tree.read('packages/verticals/src/authorization/listing-operation.ts');
        const list = (name: string): string[] =>
            statusMembers({
                source: actions,
                pattern: new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`),
                what: `literal array ${name}`
            });
        const owner = (name: string): string[] =>
            statusMembers({
                source: verticals,
                pattern: new RegExp(`${name}:\\s*\\[([\\s\\S]*?)\\]`),
                what: `OWNER_ADMITTING_STATES.${name}`
            });
        return [
            ...compareSets({
                label: 'LISTING_EDIT_STATES vs OWNER_ADMITTING_STATES.EDIT',
                expected: owner('EDIT'),
                actual: list('LISTING_EDIT_STATES')
            }),
            ...compareSets({
                label: 'LISTING_PURGE_ON_REQUEST_STATES vs OWNER_ADMITTING_STATES.DELETE',
                expected: owner('DELETE'),
                actual: list('LISTING_PURGE_ON_REQUEST_STATES')
            })
        ];
    }
};

/**
 * The three verticals retain their content editing routes after the old
 * subscription gate is removed. Scan the route definitions so a route cannot
 * silently keep a dependency on the retired billing middleware.
 */
const contentEditGateCoverage: ApiStaticRule = {
    id: 'content-edit-gate-coverage',
    origin: 'apps/api/test/routes/content-edit-gate-coverage.guard.test.ts',
    check: ({ tree }) =>
        VERTICALS.flatMap((vertical) => {
            const routes = tree
                .walk({ dir: `${ROUTES}/${vertical}/protected`, shallow: true })
                .filter((file) => file.endsWith('.ts') && !file.endsWith('/index.ts'))
                .filter((file) => /method:\s*'(?:post|put|patch|delete)'/.test(tree.read(file)));
            return [
                ...(routes.length > 10
                    ? []
                    : [`${vertical}: only ${routes.length} mutating protected routes found`]),
                ...routes
                    .filter((file) => /requireLiveSubscription\s*\(/.test(tree.read(file)))
                    .map(
                        (file) => `${file}: declares the retired requireLiveSubscription middleware`
                    )
            ];
        })
};

/** Wired route (relative to `src/routes`) → the content method its scope wraps. */
const CONTENT_CALL_WIRED: Readonly<Record<string, string>> = {
    'accommodation/admin/patch.ts': 'accommodationService.update',
    'accommodation/admin/update.ts': 'accommodationService.update',
    'accommodation/admin/restoreMedia.ts': 'accommodationService.restoreMedia',
    'accommodation/admin/addMedia.ts': 'accommodationService.addMedia',
    'accommodation/admin/addFeaturedMedia.ts': 'accommodationService.addFeaturedMedia',
    'accommodation/admin/archiveMedia.ts': 'accommodationService.archiveMedia',
    'accommodation/admin/removeMedia.ts': 'accommodationService.removeMedia',
    'accommodation/admin/reorderMedia.ts': 'accommodationService.reorderMedia',
    'accommodation/admin/setFeaturedMedia.ts': 'accommodationService.setFeaturedMedia',
    'accommodation/admin/updateMedia.ts': 'accommodationService.updateMedia',
    'accommodation/admin/addFaq.ts': 'accommodationService.addFaq',
    'accommodation/admin/removeFaq.ts': 'accommodationService.removeFaq',
    'accommodation/admin/updateFaq.ts': 'accommodationService.updateFaq',
    'accommodation/admin/reorderFaqs.ts': 'accommodationService.reorderFaqs',
    'venue/admin/changeBusinessLines.ts': 'venueService.update',
    'venue/admin/patch.ts': 'venueService.update',
    'venue/admin/update.ts': 'venueService.update',
    'experience/admin/patch.ts': 'experienceService.update',
    'experience/admin/update.ts': 'experienceService.update',
    'venue/admin/addFaq.ts': 'addVenueFaq',
    'venue/admin/addFeaturedMedia.ts': 'addVenueFeaturedMedia',
    'venue/admin/addMedia.ts': 'addVenueMedia',
    'venue/admin/removeFaq.ts': 'removeVenueFaq',
    'venue/admin/removeMedia.ts': 'removeVenueMedia',
    'venue/admin/reorderFaqs.ts': 'reorderVenueFaqs',
    'venue/admin/reorderMedia.ts': 'reorderVenueMedia',
    'venue/admin/setFeaturedMedia.ts': 'setFeaturedVenueMedia',
    'venue/admin/updateFaq.ts': 'updateVenueFaq',
    'venue/admin/updateMedia.ts': 'updateVenueMedia',
    'experience/admin/addFaq.ts': 'addExperienceFaq',
    'experience/admin/addFeaturedMedia.ts': 'addExperienceFeaturedMedia',
    'experience/admin/addMedia.ts': 'addExperienceMedia',
    'experience/admin/removeFaq.ts': 'removeExperienceFaq',
    'experience/admin/removeMedia.ts': 'removeExperienceMedia',
    'experience/admin/reorderFaqs.ts': 'reorderExperienceFaqs',
    'experience/admin/reorderMedia.ts': 'reorderExperienceMedia',
    'experience/admin/setFeaturedMedia.ts': 'setFeaturedExperienceMedia',
    'experience/admin/updateFaq.ts': 'updateExperienceFaq',
    'experience/admin/updateMedia.ts': 'updateExperienceMedia'
};

/**
 * The ONE admin EDIT route allowed to declare its administrative action: the dedicated
 * business-line route (owner decision 2026-11-05, HOS-1875). ACC_15 is the default action
 * of a foreign EDIT and declaring it would send a host editing her own listing through
 * step 3.
 */
const CONTENT_CALL_DECLARED_ACTION: Readonly<Record<string, string>> = {
    'venue/admin/changeBusinessLines.ts': 'ACC_27'
};

/**
 * Action 15 (ACC:15, HOS-1493) reaches the service only through
 * `runListingContentCall`: the admin route that ran the listing-access chain
 * opens the ACC_15 scope around its ONE content service call, and the service
 * authorizes, audits and notifies the owner only inside that scope.
 *
 * This guard pins the inventory of admin EDIT routes of the three verticals:
 * - every route wraps exactly one call, and that call is its content method
 *   (never a read, never the whole handler, never a second call);
 * - the venue and experience photo and FAQ routes call module-level
 *   service functions, named here instead of a `service.method`;
 * - a new admin EDIT route fails here until it is classified.
 */
const listingContentCall: ApiStaticRule = {
    id: 'listing-content-call',
    origin: 'apps/api/test/routes/listing-content-call.guard.test.ts',
    check: ({ tree }) => {
        const discovered = VERTICALS.flatMap((vertical) =>
            tree
                .walk({ dir: `${ROUTES}/${vertical}/admin`, shallow: true })
                .filter((file) => file.endsWith('.ts'))
                .filter((file) => /operation:\s*'EDIT'/.test(stripCommentLines(tree.read(file))))
                .map((file) => relativeTo({ base: ROUTES, path: file }))
        );
        const violations = compareSets({
            label: 'admin EDIT routes vs the classified inventory',
            expected: Object.keys(CONTENT_CALL_WIRED),
            actual: discovered
        });
        for (const [route, method] of Object.entries(CONTENT_CALL_WIRED)) {
            const file = `${ROUTES}/${route}`;
            if (!tree.exists(file)) continue;
            const source = stripCommentLines(tree.read(file));
            const escaped = method.replace('.', '\\.');
            const scopes = source.match(/runListingContentCall\(/g) ?? [];
            const wrapped = new RegExp(
                `runListingContentCall\\(\\{\\s*ctx,\\s*run:\\s*\\(\\)\\s*=>\\s*${escaped}\\(`
            ).test(source);
            const calls = source.match(new RegExp(`${escaped}\\(`, 'g')) ?? [];
            if (scopes.length !== 1 || !wrapped || calls.length !== 1) {
                violations.push(
                    `${file}: must wrap exactly one ${method}( call in runListingContentCall (scopes ${scopes.length}, calls ${calls.length}, wrapped ${wrapped})`
                );
            }
            const declared = CONTENT_CALL_DECLARED_ACTION[route];
            if (declared === undefined && /administrativeAction:/.test(source)) {
                violations.push(
                    `${file}: must not declare administrativeAction (ACC_15 is the default)`
                );
            }
            if (
                declared !== undefined &&
                !new RegExp(`administrativeAction: '${declared}'`).test(source)
            ) {
                violations.push(`${file}: must declare administrativeAction '${declared}'`);
            }
        }
        return violations;
    }
};

const STEP2_DECLARATION =
    /^\s*emailUnverifiedOperation:\s*'(REACTIVATE_LISTING|DELETE_LISTING|READ_OWN)',?\s*$/m;
const STEP2_LISTING = /listingAccess:\s*\{[^}]*operation:\s*'(REACTIVATE|DELETE|READ_OWN)'/s;

/**
 * TEST:1692:4: protected closed-list routes declare their step-2 operation. The current
 * instrument is three REACTIVATE, three DELETE and twenty-eight GET READ_OWN declarations
 * (HOS-2495 added the three owner photo-allowance reads, HOS-2033 the owner video status
 * read, HOS-2707 the two owner received-reviews reads). REACTIVATE_LISTING and DELETE_LISTING are allowed only with matching listing
 * access.
 */
const emailUnverifiedDeclarations: ApiStaticRule = {
    id: 'email-unverified-declarations',
    origin: 'apps/api/test/routes/email-unverified-declarations.guard.test.ts',
    check: ({ tree }) => {
        const rows = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts') && file.includes('/protected/'))
            .map((file) => ({ file, text: stripCommentsKeepUrls(tree.read(file)) }));
        const access = (text: string): string | undefined => STEP2_LISTING.exec(text)?.[1];
        const isGet = (text: string): boolean => /method:\s*'get'/.test(text);
        const violations: string[] = [];
        const count = (op: string, onlyGet: boolean): number =>
            rows.filter(({ text }) => access(text) === op && (!onlyGet || isGet(text))).length;
        if (count('REACTIVATE', false) !== 3)
            violations.push(`expected 3 REACTIVATE routes, found ${count('REACTIVATE', false)}`);
        if (count('DELETE', false) !== 3)
            violations.push(`expected 3 DELETE routes, found ${count('DELETE', false)}`);
        // HOS-3066: +2 (venue|experience/protected/getVideoUpload.ts).
        // HOS-2705: +1 (experience/protected/listPromotions.ts, as the venue one).
        // HOS-2265: +1 (venue/protected/eventStats.ts). HOS-2275: +2 (getReservationSettings.ts and getReservations.ts).
        // HOS-2278: +1 (venue/protected/getBirthdayBenefit.ts).
        // HOS-354: +1 (listing-preview/protected/preview-link.ts, status read).
        // HOS-1040: +1 (experience/protected/reservations.ts).
        // HOS-4469: +1 (accommodation/protected/units/getUnits.ts).
        // HOS-4473: +1 (accommodation/protected/units/getCommonAreas.ts).
        // HOS-4028: +1 (accommodation/protected/units/unitGroupMedia.ts, the photos of a group).
        // HOS-4123: +1 (accommodation/protected/units/unitStats.ts, the statistics by group).
        if (count('READ_OWN', true) !== 35)
            violations.push(`expected 35 GET READ_OWN routes, found ${count('READ_OWN', true)}`);
        const readOwn = rows
            .filter(({ text }) => isGet(text) && access(text) === 'READ_OWN')
            .map(({ file }) => file);
        for (const vertical of VERTICALS) {
            const file = `${ROUTES}/${vertical}/protected/getPhotoAllowance.ts`;
            if (!readOwn.includes(file)) violations.push(`${file}: must be a GET READ_OWN route`);
        }
        const STEP: Readonly<Record<string, string>> = {
            REACTIVATE: 'REACTIVATE_LISTING',
            DELETE: 'DELETE_LISTING',
            READ_OWN: 'READ_OWN'
        };
        for (const { file, text } of rows) {
            const op = access(text);
            const step = STEP2_DECLARATION.exec(text)?.[1];
            if (op !== undefined && (op !== 'READ_OWN' || isGet(text)) && step !== STEP[op]) {
                violations.push(
                    `${file}: ${op} listing access must declare emailUnverifiedOperation '${STEP[op]}'`
                );
            }
            if (step === 'REACTIVATE_LISTING' && op !== 'REACTIVATE')
                violations.push(`${file}: REACTIVATE_LISTING without REACTIVATE access`);
            if (step === 'DELETE_LISTING' && op !== 'DELETE')
                violations.push(`${file}: DELETE_LISTING without DELETE access`);
        }
        return violations;
    }
};

/** A call that returns a listing with its embedded `faqs` relation, or the dedicated FAQ list. */
const FAQ_READ = /\.(getById|getBySlug|getByName|getByField)\(|\blist\w*Faqs\(/;
const FAQ_GATE_ONLY_READERS: Readonly<Record<string, string>> = {
    'venue/public/getPromotions.ts':
        'HOS-2271: reads the venue only to require PUBLISHED; responds with promotions, never the venue',
    'experience/public/getPromotions.ts':
        'HOS-2705: reads the experience only to require PUBLISHED; responds with promotions, never the experience'
};
const FAQ_HELPER_CALL = /\b(?:withPublicVisibleFaqs|filterPublicFaqs)\(\s*([A-Za-z_$][\w$]*)/g;

/** Whether a FAQ filter call comes after the read AND wraps a value derived from it. */
export function wrapsTheRead(source: string): boolean {
    const readAt = source.search(FAQ_READ);
    const names = new Set<string>(['result']);
    for (const m of source.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*result\.data/g)) {
        if (m[1]) names.add(m[1]);
    }
    return [...source.matchAll(FAQ_HELPER_CALL)].some(
        (m) => m.index > readAt && names.has(m[1] ?? '')
    );
}

/**
 * Every public venue or experience read that returns a WHOLE listing filters hidden FAQs
 * (HOS-1263).
 *
 * WHY A STATIC GUARD: the services load `faqs: true` by default, so any route
 * that returns `getById` / `getBySlug` data ships the embedded FAQs whether or
 * not it ever mentions the word `faqs`. Forgetting the filter therefore leaves
 * no trace in the file and no failing test, and it already happened once: the
 * dedicated `/faqs` route filtered while the listing page's own read did not.
 * This scans the public directory of each venue or experience vertical for anything
 * that calls the service's whole-entity reads. Gate-only readers are exempt with a
 * reason, and must still never return a `faqs` field.
 */
const listingFaqVisibility: ApiStaticRule = {
    id: 'listing-faq-visibility',
    origin: 'apps/api/test/utils/listing-faq-visibility.guard.test.ts',
    check: ({ tree }) => {
        const all = ['venue', 'experience']
            .flatMap((vertical) => tree.walk({ dir: `${ROUTES}/${vertical}/public` }))
            .filter((file) => file.endsWith('.ts') && FAQ_READ.test(tree.read(file)));
        const isGateOnly = (file: string): boolean =>
            relativeTo({ base: ROUTES, path: file }) in FAQ_GATE_ONLY_READERS;
        const readers = all.filter((file) => !isGateOnly(file));
        const gateOnly = all.filter(isGateOnly);
        return [
            ...(readers.length >= 6
                ? []
                : [`only ${readers.length} whole-entity FAQ readers found, expected >= 6`]),
            ...compareSets({
                label: 'gate-only FAQ readers',
                expected: Object.keys(FAQ_GATE_ONLY_READERS),
                actual: gateOnly.map((file) => relativeTo({ base: ROUTES, path: file }))
            }),
            ...gateOnly
                .filter((file) => /\bfaqs\b/.test(tree.read(file)))
                .map((file) => `${file}: a gate-only reader must not return faqs`),
            ...readers
                .filter((file) => !wrapsTheRead(tree.read(file)))
                .map((file) => `${file}: must wrap the returned listing in the FAQ filter`)
        ];
    }
};

/**
 * Static guard: every route that removes a media row must also hand the service a media
 * provider, so the Cloudinary binary is deleted with it (HOS-372).
 *
 * The provider is OPTIONAL on all three verticals' `removeMedia` entry points (local dev
 * and CI run without Cloudinary), so a new route can silently omit it: the row disappears
 * and the binary is orphaned. Discovery-based: every file referencing a remove-media
 * symbol must reference `getMediaProvider`.
 *
 * What this guard does NOT verify:
 * - That the provider is actually non-null at runtime (it is null without
 *   Cloudinary credentials, by design).
 * - The ORDER of the deletion (binary before row), covered by
 *   `packages/service-core/test/services/venue/venue.media.test.ts`.
 * - Any caller outside `apps/api/src/routes/`.
 */
const removeMediaDeletesAsset: ApiStaticRule = {
    id: 'remove-media-deletes-asset',
    origin: 'apps/api/test/routes/media/remove-media-deletes-asset.guard.test.ts',
    check: ({ tree }) => {
        const callSites = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts'))
            .filter((file) =>
                ['removeVenueMedia', 'removeExperienceMedia', '.removeMedia('].some((symbol) =>
                    tree.read(file).includes(symbol)
                )
            );
        return [
            ...(callSites.length >= 6
                ? []
                : [`only ${callSites.length} remove-media call sites found, expected >= 6`]),
            ...callSites
                .filter((file) => !tree.read(file).includes('getMediaProvider'))
                .map((file) => `${file}: removes a media row without passing getMediaProvider()`)
        ];
    }
};

/** The listing rules, in report order. */
export const LISTING_RULES: readonly ApiStaticRule[] = [
    listingModerationPermission,
    listingAdminActionParity,
    contentEditGateCoverage,
    listingContentCall,
    emailUnverifiedDeclarations,
    listingFaqVisibility,
    removeMediaDeletesAsset
];
