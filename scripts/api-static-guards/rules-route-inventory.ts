/**
 * @file rules-route-inventory.ts
 * @description api static guards that inventory admin and protected routes: services
 * listed through `adminList`, and protected GET routes that could read a write permission
 * (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it replaces.
 */

import { posix } from 'node:path';
import {
    type ApiStaticRule,
    ROUTES,
    relativeTo,
    type SourceTree,
    stripCommentLines,
    stripCommentsKeepUrls
} from './core.js';

/** The number of protected GET routes today. Each addition is logged below with its reason. */
// HOS-2101: +1 (ai/protected/listing-questions.ts, owner-scoped, no write permission).
// HOS-1809: +1 (accommodation/protected/sectionStates.ts, owner-scoped READ_OWN, no permission).
// HOS-2184: +1 (ai-connection/protected/list.ts, owner-scoped, no write permission).
// HOS-2119: +1 (views/protected/traffic-stats.ts, owner-scoped via enforceUserGate, no write permission).
// HOS-2270: +1 (venue/protected/listPromotions.ts, owner-scoped READ_OWN, OWNER_PROMOTION_VIEW_OWN).
// HOS-2705: +1 (experience/protected/listPromotions.ts, the same owner-scoped READ_OWN read for experiences).
// HOS-2256: +1 (venue/protected/getWhatsapp.ts, per-visitor read of a number the owner chose to share, no write permission).
// HOS-2348: +1 (ai-connection/protected/activity.ts, scope forced to the session user, no permission).
// HOS-2261: +1 (venue/protected/stats.ts, owner-scoped READ_OWN advanced metrics).
// HOS-2475/HOS-2476: +2 (venue|experience/protected/mineStats.ts, owner dashboard aggregate scoped to actor.id, VENUE_EDIT_OWN / EXPERIENCE_EDIT_OWN).
// Mi cuenta decision 22: +1 (host-trade/protected/mine-tab-counts.ts, the caller's own listing counts, auth-only, no permission).
// HOS-2184 phase B: +1 (ai-connection/protected/access.ts, scope forced to the session user, no permission).
// HOS-2707: +2 (venue|experience/protected/reviewReply.ts GET /reviews/received, owner-scoped READ_OWN via listingAccess, no write permission).
// HOS-2199: +1 (user/protected/received-reviews.ts, scoped in SQL to accommodations.owner_id = actor.id, no write permission).
// HOS-2495: +3 (accommodation|venue|experience/protected/getPhotoAllowance.ts, owner-scoped READ_OWN via listingAccess, no permission).
// HOS-2674: +1 (user/protected/ai-usage.ts, the caller's own AI quota balances, READ_OWN, no permission).
// HOS-2756: +1 (user/protected/pending-items.ts, the caller's own pending counts, READ_OWN, no permission).
// HOS-2185: +1 (whatsapp-assistant/protected/link-status.ts, the caller's own WhatsApp link state, auth-only, no permission).
// HOS-2205: +1 (ai/protected/editor-availability.ts, whether editor AI is configured, READ_OWN, no permission).
// HOS-2187: +1 (host-trade/protected/contact-click.ts, the provider's own contact-attempts total, owner-scoped by row ownership, no write permission).
// HOS-2588: +1 (accommodation/protected/calendarExport.ts GET, strictly owner-scoped, status only, no URL).
// HOS-2709: +1 (experience/protected/getWhatsapp.ts, the configured WhatsApp number of a published experience for any signed-in account, no permission, no write path).
// HOS-2033: +1 (accommodation/protected/getVideoUpload.ts GET, READ_OWN, no permission).
// HOS-2639: +1 (newsletter/protected/schedule-optouts.ts GET, the signed-in account's own per-template opt-outs, no permission, no write path).
// HOS-3066: +2 (venue|experience/protected/getVideoUpload.ts GET, READ_OWN, no permission).
// HOS-3050: +1 (user/protected/received-listing-reviews.ts, scoped in SQL to venues|experiences.owner_id = actor.id, no write permission).
// HOS-3112: +1 (accommodation/protected/calendarGoogleCalendars.ts GET, lists the connected Google account's calendars, owner-scoped via assertOccupancyManageAccess, no write permission).
// HOS-1040: +1 for the owner-scoped experience departures read.
// HOS-3048 adds two mounts per new vertical, reusing the two GET definitions already counted here.
// HOS-3058: +1 (referral/protected/me.ts, the caller's own referrals, auth-only, no permission; mints the caller's own referral code on first read when eligible, spec §7.5).
// HOS-3104: +1 (referral/protected/referee-discount.ts, the caller's own referee discount eligibility, auth-only, no permission, no write path).
// HOS-2265: +1 (venue/protected/eventStats.ts, owner-scoped READ_OWN per-event agenda statistics, gated on venue_event_stats via listingAccess capabilities, no write permission).
// HOS-2275 (after HOS-2265): +3 (venue/protected/getReservationSettings.ts and getReservations.ts, owner-scoped READ_OWN via listingAccess, no permission; venue-reservation/protected/guest.ts, the caller's own reservations, auth-only, no permission).
// HOS-2277 / HOS-2278: +2 (venue/protected/getBirthdayBenefit.ts, owner-scoped READ_OWN via listingAccess, no permission; venue-reservation/protected/group.ts, the caller's own group memberships, auth-only, no permission).
// HOS-354: +1 (listing-preview/protected/preview-link.ts, status of a listing's preview link, owner-scoped READ_OWN via listingAccess, no permission, never returns the token; mounted once per vertical).
// HOS-354: +3 (account-access/protected/{operator,manager,history}.ts: an operator's own accesses, the managers' list gated by ACCOUNT_ACT_AS_MANAGE, and the caller's own access history; no write path).
// HOS-354: +1 (account-access/protected/accounts.ts, the draft listings of an account the caller created, only while they hold its access; no write path).
// HOS-1040: +2 (experience/protected/reservations.ts, owner-scoped READ_OWN via listingAccess; experience-reservation/protected/guest.ts, the caller's own reservations, auth-only). One mount each.
// HOS-4469: +1 (accommodation/protected/units/getUnits.ts, the owner's units, READ_OWN via listingAccess, no permission).
// HOS-4473: +1 (accommodation/protected/units/getCommonAreas.ts, the owner's common areas, READ_OWN via listingAccess, no permission).
// HOS-4089: +1 (accommodation/protected/units/calendarExport.ts GET, strictly owner-scoped, status only, no URL).
// HOS-4088: +1 (accommodation/protected/units/calendarSync.ts GET, the calendars of the units, owner-scoped via assertOccupancyReadAccess, no URL).
// HOS-4054: +1 (accommodation/protected/units/conversion.ts GET, the owner's open conversion, READ_OWN via listingAccess, no permission).
// HOS-4028: +1 (accommodation/protected/units/unitGroupMedia.ts, the owner's photos of a unit group, READ_OWN via listingAccess, no permission).
// HOS-4098: +1 (accommodation/protected/units/calendarGoogle.ts GET, lists the calendars of the Google account of a unit, owner-scoped via assertOccupancyManageAccess, no write permission).
// HOS-4123: +1 (accommodation/protected/units/unitStats.ts, the owner's statistics by unit group, READ_OWN + view_unit_stats via listingAccess, no permission).
const EXPECTED_GET_PROTECTED_COUNT = 156;
/** HOS-1703: empty on purpose; add a file only with a linked owner decision. */
const PENDING_OWNER_DECISION: readonly string[] = [];

/**
 * TEST:1693:4: no protected GET route reads ACCOMMODATION_UPDATE_ANY as a read bypass,
 * except declared owner decisions; the inspection sheet routes use
 * ACCOMMODATION_VIEW_ALL; the protected GET route count is pinned. TEST:1703:4: the
 * service read gates behind protected GET routes use the inspection permission too.
 */
const protectedGetWritePermission: ApiStaticRule = {
    id: 'protected-get-write-permission',
    origin: 'apps/api/test/routes/protected-get-write-permission.guard.test.ts',
    check: ({ tree }) => {
        const gets = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts'))
            .map((file) => ({
                file: relativeTo({ base: ROUTES, path: file }),
                text: stripCommentsKeepUrls(tree.read(file))
            }))
            .filter(
                ({ file, text }) =>
                    file.split('/').includes('protected') && /^\s*method:\s*'get',?\s*$/m.test(text)
            );
        const byFile = new Map(gets.map((row) => [row.file, row.text]));
        const UPDATE_ANY = /PermissionEnum\.ACCOMMODATION_UPDATE_ANY\b/;
        const violations: string[] = [];
        for (const { file, text } of gets) {
            if (!PENDING_OWNER_DECISION.includes(file) && UPDATE_ANY.test(text))
                violations.push(`${file}: protected GET reads ACCOMMODATION_UPDATE_ANY`);
        }
        for (const file of PENDING_OWNER_DECISION) {
            if (!UPDATE_ANY.test(byFile.get(file) ?? ''))
                violations.push(
                    `${file}: pending owner decision must be a GET protected route reading UPDATE_ANY`
                );
        }
        for (const file of [
            'accommodation/protected/getById.ts',
            'accommodation/protected/qrCode.ts',
            'accommodation/protected/qrSheet.ts',
            'accommodation-external-reputation/protected/listListings.ts'
        ]) {
            if (!/PermissionEnum\.ACCOMMODATION_VIEW_ALL\b/.test(byFile.get(file) ?? '')) {
                violations.push(
                    `${file}: must be a GET protected route using ACCOMMODATION_VIEW_ALL`
                );
            }
        }
        if (!byFile.has('accommodation/protected/import-from-url-access.ts')) {
            violations.push(
                'accommodation/protected/import-from-url-access.ts: must be in the protected GET inventory'
            );
        }
        if (gets.length !== EXPECTED_GET_PROTECTED_COUNT) {
            violations.push(
                `expected ${EXPECTED_GET_PROTECTED_COUNT} protected GET routes, found ${gets.length}`
            );
        }
        const serviceRoot = 'packages/service-core/src/services/accommodation';
        const occupancy = stripCommentsKeepUrls(
            tree.read(`${serviceRoot}/accommodation.occupancy.ts`)
        );
        const media = stripCommentsKeepUrls(
            tree.read(`${serviceRoot}/accommodation.media-reader.ts`)
        );
        const readGate = occupancy.match(/function isOwnerOrInspector\([\s\S]*?\n}/)?.[0];
        const accessGate = occupancy.match(/function assertOwnerReadAccess\([\s\S]*?\n}/)?.[0];
        if (readGate === undefined || accessGate === undefined) {
            violations.push(
                `${serviceRoot}/accommodation.occupancy.ts: isOwnerOrInspector and assertOwnerReadAccess must be found`
            );
        } else {
            const gates = `${readGate}\n${accessGate}`;
            if (
                /ACCOMMODATION_UPDATE_ANY\b/.test(gates) ||
                !/ACCOMMODATION_VIEW_ALL\b/.test(gates)
            ) {
                violations.push(
                    `${serviceRoot}/accommodation.occupancy.ts: read gates must use ACCOMMODATION_VIEW_ALL, never UPDATE_ANY`
                );
            }
        }
        if (/UPDATE_ANY\b/.test(media) || !/ACCOMMODATION_VIEW_ALL\b/.test(media)) {
            violations.push(
                `${serviceRoot}/accommodation.media-reader.ts: must use ACCOMMODATION_VIEW_ALL, never UPDATE_ANY`
            );
        }
        return violations;
    }
};

/** Strips comments; line comments only at the start of a line. */
const stripAdmin = stripCommentLines;

/** The service-core service sources, by file. */
const serviceSources = (tree: SourceTree): readonly string[] =>
    tree.walk({ dir: 'packages/service-core/src/services' }).filter((file) => file.endsWith('.ts'));

type Verdict = 'configured' | 'missing' | 'out-of-scope';

/** Walks the `extends` chain of a service class looking for `adminSearchSchema`. */
function classVerdict(args: {
    readonly tree: SourceTree;
    readonly name: string;
    readonly seen?: Set<string>;
}): Verdict {
    const { tree, name } = args;
    const seen = args.seen ?? new Set<string>();
    if (seen.has(name)) return 'out-of-scope';
    seen.add(name);
    const decl = new RegExp(`export\\s+(?:abstract\\s+)?class\\s+${name}\\b`);
    const file = serviceSources(tree).find((candidate) => decl.test(tree.read(candidate)));
    if (!file) return 'out-of-scope';
    const stripped = stripAdmin(tree.read(file));
    const start = stripped.search(decl);
    if (start < 0) return 'out-of-scope';
    const rest = stripped.slice(start);
    const next = rest.slice(1).search(/\nexport\s+(?:abstract\s+)?class\s/);
    const code = next < 0 ? rest : rest.slice(0, next + 1);
    const parent = new RegExp(`class\\s+${name}\\b[^{]*?extends\\s+(\\w+)`).exec(code)?.[1];
    if (/adminSearchSchema\s*[=:]/.test(code)) return 'configured';
    if (parent === 'BaseCrudService' || parent === 'BaseCrudRelatedService') return 'missing';
    if (parent) return classVerdict({ tree, name: parent, seen });
    return 'out-of-scope';
}

/** Receivers whose service defines its own `adminList`, keyed `<routes-relative file>#<receiver>`. */
const OWN_ADMIN_LIST: Readonly<
    Record<string, { readonly serviceClass: string; readonly reason: string }>
> = {
    'newsletter/admin/subscribers.ts#getDefaultNewsletterService': {
        serviceClass: 'NewsletterSubscriberService',
        reason: 'extends BaseService and implements its own adminList (typed Drizzle query)'
    },
    'feature-flags/admin/list.ts#featureFlagService': {
        serviceClass: 'FeatureFlagService',
        reason: 'plain class with its own adminList over FeatureFlagModel'
    }
};

/** Resolves a receiver to the class it was built from, locally or in the relative module it is imported from. */
function resolveServiceClass(args: {
    readonly tree: SourceTree;
    readonly code: string;
    readonly file: string;
    readonly receiver: string;
}): string | undefined {
    const construct = new RegExp(`\\b${args.receiver}\\s*=\\s*new\\s+(\\w+)\\s*\\(`);
    const local = construct.exec(args.code)?.[1];
    if (local) return local;
    const imported = new RegExp(
        `import\\s*\\{[^}]*\\b${args.receiver}\\b[^}]*\\}\\s*from\\s*'(\\.[^']+)'`
    ).exec(args.code)?.[1];
    if (!imported) return undefined;
    const base = posix.normalize(
        posix.join(posix.dirname(args.file), imported.replace(/\.js$/, ''))
    );
    const candidate = [`${base}.ts`, `${base}/index.ts`].find((path) => args.tree.exists(path));
    return candidate ? construct.exec(args.tree.read(candidate))?.[1] : undefined;
}

/**
 * Static guard (HOS-1985): every service an admin route lists through the inherited
 * `BaseCrudService.adminList` must configure `adminSearchSchema`.
 *
 * Without it `adminList` answers 500 `CONFIGURATION_ERROR` at request time; that happened
 * on `GET /admin/content-moderation/terms` and was invisible to every test that mocked the
 * service. It scans `apps/api/src/routes` for `<receiver>.adminList(` (and
 * `<factory>().adminList(`), resolves the receiver to the class it was built from, and
 * requires `adminSearchSchema` on it or on a service class it extends. Services that do
 * not extend `BaseCrudService` define their own `adminList` and are allowlisted with a
 * reason; each entry must still resolve outside the BaseCrud hierarchy. Controls:
 * `SponsorshipLevelService` is `missing` and `ContentModerationTermService` `configured`.
 */
const adminListSearchSchema: ApiStaticRule = {
    id: 'admin-list-search-schema',
    origin: 'apps/api/test/routes/admin-list-search-schema.guard.test.ts',
    check: ({ tree }) => {
        const calls = tree
            .walk({ dir: ROUTES })
            .filter((file) => file.endsWith('.ts'))
            .flatMap((file) => {
                const code = stripAdmin(tree.read(file));
                const rel = relativeTo({ base: ROUTES, path: file });
                return [...code.matchAll(/(?:(\w+)|(\w+)\(\s*\))\s*\.adminList\(/g)].map(
                    (match) => {
                        const receiver = match[1] ?? match[2] ?? '';
                        const allow = OWN_ADMIN_LIST[`${rel}#${receiver}`];
                        return {
                            file: rel,
                            receiver,
                            serviceClass:
                                allow?.serviceClass ??
                                resolveServiceClass({ tree, code, file, receiver })
                        };
                    }
                );
            });
        const violations: string[] =
            calls.length > 20 ? [] : [`only ${calls.length} adminList calls found, expected > 20`];
        if (!calls.some((call) => call.receiver === 'getDefaultNewsletterService'))
            violations.push('the call-expression receiver form is no longer seen');
        for (const call of calls) {
            if (!call.serviceClass)
                violations.push(
                    `${call.file} (${call.receiver}): receiver resolves to no service class`
                );
            else if (classVerdict({ tree, name: call.serviceClass }) === 'missing')
                violations.push(`${call.file}: ${call.serviceClass} has no adminSearchSchema`);
        }
        for (const [key, { serviceClass }] of Object.entries(OWN_ADMIN_LIST)) {
            if (classVerdict({ tree, name: serviceClass }) !== 'out-of-scope')
                violations.push(`${key}: ${serviceClass} is inside the BaseCrud hierarchy`);
            if (!calls.some((call) => `${call.file}#${call.receiver}` === key))
                violations.push(`${key}: allowlisted call no longer exists`);
        }
        if (classVerdict({ tree, name: 'SponsorshipLevelService' }) !== 'missing')
            violations.push('negative control: SponsorshipLevelService must read as missing');
        if (classVerdict({ tree, name: 'ContentModerationTermService' }) !== 'configured')
            violations.push(
                'positive control: ContentModerationTermService must read as configured'
            );
        return violations;
    }
};

/** The route-inventory rules, in report order. */
export const ROUTE_INVENTORY_RULES: readonly ApiStaticRule[] = [
    protectedGetWritePermission,
    adminListSearchSchema
];
