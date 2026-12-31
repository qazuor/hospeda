/**
 * @file rules-service-core-sites.ts
 * @description Two `packages/service-core` call-site inventories of
 * `check:package-scanners` (HOS-2808 T-7.4): provider cancellations (HOS-1603) and the
 * born-featured cover path (HOS-803). Each keeps the header of the vitest file it replaces.
 */

import { type ScannerRule, scanFloor } from './core.js';

const SC = 'packages/service-core/src';
const BILLING = `${SC}/services/billing`;

/** Removes line and block comments while preserving quoted strings and template contents. */
export function stripCommentsKeepStrings(source: string): string {
    let result = '';
    let state: 'code' | 'single' | 'double' | 'template' | 'line' | 'block' = 'code';
    for (let i = 0; i < source.length; i++) {
        const char = source[i] ?? '';
        const next = source[i + 1];
        if (state === 'line') {
            if (char === '\n') {
                result += char;
                state = 'code';
            }
            continue;
        }
        if (state === 'block') {
            if (char === '*' && next === '/') {
                state = 'code';
                i++;
            }
            continue;
        }
        if (state !== 'code') {
            result += char;
            if (char === '\\') {
                result += next ?? '';
                i++;
                continue;
            }
            if (
                (state === 'single' && char === "'") ||
                (state === 'double' && char === '"') ||
                (state === 'template' && char === '`')
            ) {
                state = 'code';
            }
            continue;
        }
        if (char === '/' && next === '/') {
            state = 'line';
            i++;
            continue;
        }
        if (char === '/' && next === '*') {
            state = 'block';
            i++;
            continue;
        }
        if (char === "'") state = 'single';
        else if (char === '"') state = 'double';
        else if (char === '`') state = 'template';
        result += char;
    }
    return result;
}

/** A cancellation of ours. */
export const CANCEL_CALL = /\b(?:provider\.cancel|cancelOurAuthorization)\(/;
const RECORD_CALL = /\brecordProviderCancellationDecided\(/;

/** Files allowed to cancel without recording, each with its reason. */
const CANCEL_EXEMPT: Readonly<Record<string, string>> = {
    'addon/addon-provider-cancellation.ts':
        'A5 records its decision in addon-instance-a5.ts, inside the A5 transaction; this file only performs the call after the commit (HOS-1883 split)',
    'addon/addon-instance-a6-provider.ts':
        'A6 records its decision in addon-instance-a6.ts, inside the A6 transaction; this file only performs the call after the commit (AC:B10:6)',
    'subscription/successor-cut-after-commit.ts':
        'S31 records its decision in successor-cutter, inside the S6/S12 transaction; this file only performs the call after the commit (AC:B8b:13)',
    'subscription/cancel-direct-provider.ts':
        'S23/S24 record their decision in cancel-direct-subscription.service.ts, inside their transaction; this file only performs the call after the commit (HOS-3573 split)',
    'agreement/authorize-agreement.service.ts':
        'S39 of a replaced agreement attempt records its decision in claim-agreement-authorization.ts, inside the claim transaction; this file only performs the call after the commit (HOS-3357)',
    'agreement/agreement-exit.ts':
        'every payer it cancels was ended by an act that recorded its decision in its own transaction (S39, S40, S3, S16); this file only performs or retries the call after the commit (HOS-4546)',
    'subscription/service-end-s12-chargeback.ts':
        'S12 by chargeback only leaves CANCEL_SCHEDULED: S11 already recorded the decision on an agreement payer, and this call only repeats it when its first attempt did not land (HOS-3567)',
    'reconciliation/cancel-our-authorization.ts': 'the helper itself; its callers register',
    'reconciliation/sweep/our-cancellation-retry.ts': 'retries a decision already registered',
    'reconciliation/creations/creations-sweep.service.ts':
        'cancels duplicate creations that never became our row, AC:B11:23',
    // HOS-3104: moved out of start-subscription.service.ts (500-line cap) unchanged.
    'subscription/close-declined-attempts.ts':
        'S1 re-cancels the preapproval of a CHARGE_DECLINED row whose S16 already registered',
    'subscription/suspend-for-arrears.service.ts':
        'S6 leaves the row SUSPENDED, live: not one of the eleven rows of salvedad 4, B11.md:372',
    'subscription/suspend-for-chargeback.service.ts':
        'S6 by its third event leaves the row SUSPENDED, live, like the other S6 events',
    'subscription/cancel-succession-predecessor.service.ts':
        'S17 writes CANCELLED only after the re-read confirms the cancellation; its retry is the state re-evaluation, not the sweep (AC:B8b:9)'
};

/**
 * HOS-1603, AC:B11:6: every cancellation of ours registers its decision. The sweep's retry
 * population is the set of `subscription.provider_cancellation_decided` events, so a call
 * site that sends `provider.cancel(` without recording one leaves a terminal row whose
 * preapproval nobody re-reads. (a) every cancelling file records or is exempt with a
 * reason; (b) at least five callers and the four known registrants are scanned; (c) no
 * exemption is stale.
 */
const providerCancelSites: ScannerRule = {
    id: 'provider-cancel-sites',
    origin: 'packages/service-core/test/services/billing/reconciliation/provider-cancel-sites.guard.test.ts',
    check: ({ tree }) => {
        const callers = tree
            .walk({ dir: BILLING })
            .filter((path) => path.endsWith('.ts'))
            .map((path) => ({
                path: path.slice(BILLING.length + 1),
                code: stripCommentsKeepStrings(tree.read(path))
            }))
            .filter(({ code }) => CANCEL_CALL.test(code));
        const out = callers
            .filter(({ path, code }) => !RECORD_CALL.test(code) && !(path in CANCEL_EXEMPT))
            .map(
                ({ path }) =>
                    `${BILLING}/${path}: cancels without recordProviderCancellationDecided`
            );
        if (callers.length < 5)
            out.push(`only ${callers.length} cancelling file(s), expected >= 5`);
        const registrants = new Set(
            callers.filter(({ code }) => RECORD_CALL.test(code)).map(({ path }) => path)
        );
        for (const expected of [
            'subscription/expire-authorization-windows.service.ts',
            'subscription/decline-first-charge.service.ts',
            'subscription/cancel-inherited-tourist-vip.service.ts',
            'reconciliation/handle-unknown-authorization.service.ts'
        ]) {
            if (!registrants.has(expected))
                out.push(`${BILLING}/${expected}: no longer a registrant`);
        }
        const callerPaths = new Set(callers.map(({ path }) => path));
        for (const [path, reason] of Object.entries(CANCEL_EXEMPT)) {
            if (reason.length === 0 || !callerPaths.has(path))
                out.push(`${BILLING}/${path}: stale exemption`);
        }
        return out;
    }
};

/** Strips block comments and whole-line `//` comments so prose never counts. */
function stripCommentLines(source: string): string {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line) => (line.trim().startsWith('//') ? '' : line))
        .join('\n');
}

/** Every `isFeatured: true` site of service-core, classified (set equality). */
const FEATURED_TRUE_SITES: readonly {
    readonly file: string;
    readonly kind: 'create-cover' | 'promote' | 'read-filter';
}[] = [
    { file: 'services/media/owned-media-featured-port.ts', kind: 'create-cover' },
    { file: 'services/accommodation/accommodation.media-sync.ts', kind: 'create-cover' },
    { file: 'services/accommodation/accommodation.service.ts', kind: 'promote' },
    { file: 'services/venue/venue.media.ts', kind: 'promote' },
    { file: 'services/experience/experience.media.ts', kind: 'promote' },
    { file: 'services/post/post.media.ts', kind: 'promote' },
    { file: 'services/event/event.media.ts', kind: 'promote' },
    { file: 'services/post/post.service.ts', kind: 'read-filter' }
];

/**
 * HOS-803: the born-featured cover path has exactly one implementation. Every site in
 * service-core matching the LITERAL `isFeatured: true` is classified as a create, a
 * promotion or a read filter, and every featured-media entry point routes through the
 * shared primitive. It does not see `isFeatured: flag`, `{ ...base, isFeatured }`,
 * `isFeatured: true as boolean`, sql`true` or raw SQL: an indirect create walks past it.
 * There are two creates; the legacy JSONB mirror (`accommodation.media-sync.ts`) is
 * exempt because it rewrites rows for photos the JSONB already held.
 */
const featuredMediaSingleImplementation: ScannerRule = {
    id: 'featured-media-single-implementation',
    origin: 'packages/service-core/test/services/media/featured-media-single-implementation.guard.test.ts',
    check: ({ tree }) => {
        const read = (path: string): string => stripCommentLines(tree.read(`${SC}/${path}`));
        const files = tree
            .walk({ dir: SC })
            .filter((path) => path.endsWith('.ts') && !path.endsWith('.d.ts'));
        const out: string[] = [...scanFloor({ label: SC, files })];
        const found = files
            .filter((path) =>
                /isFeatured:\s*(true|!isProposal)/.test(stripCommentLines(tree.read(path)))
            )
            .map((path) => path.slice(SC.length + 1));
        const classified = new Set(FEATURED_TRUE_SITES.map((site) => site.file));
        for (const path of found)
            if (!classified.has(path))
                out.push(`${SC}/${path}: unclassified isFeatured: true site`);
        for (const path of classified)
            if (!found.includes(path))
                out.push(`${SC}/${path}: classified but no isFeatured: true site`);
        for (const { file, fn } of [
            { file: 'services/accommodation/accommodation.service.ts', fn: 'addFeaturedMedia' },
            { file: 'services/venue/venue.media.ts', fn: 'addVenueFeaturedMedia' },
            { file: 'services/experience/experience.media.ts', fn: 'addExperienceFeaturedMedia' }
        ]) {
            const whole = read(file);
            const start = whole.indexOf(fn);
            if (start < 0) {
                out.push(`${file}: ${fn} not found`);
                continue;
            }
            const source = whole.slice(start, start + 3000);
            for (const needle of ['addFeaturedMediaRow', 'buildOwnedMediaFeaturedPort']) {
                if (!source.includes(needle)) out.push(`${file}: ${fn} must delegate to ${needle}`);
            }
        }
        const primitive = read('services/media/add-featured-media.ts');
        const deleteAt = primitive.indexOf('port.deletePrevious(');
        const createAt = primitive.indexOf('port.createFeatured(');
        if (deleteAt < 0 || createAt < 0 || createAt <= deleteAt) {
            out.push(
                'add-featured-media.ts: must release (deletePrevious) before it creates (createFeatured)'
            );
        }
        if (/countVisibleGallery|entityGalleryCap/.test(primitive))
            out.push('add-featured-media.ts: consults a gallery count');
        const port = read('services/media/owned-media-featured-port.ts');
        const body = port.slice(port.indexOf('deletePrevious:'), port.indexOf('createFeatured:'));
        for (const required of [
            /mediaModel\.update\(/,
            /isFeatured:\s*false/,
            /mediaModel\.softDelete\(/
        ]) {
            if (!required.test(body))
                out.push(`owned-media-featured-port.ts deletePrevious: must match ${required}`);
        }
        if (!(body.indexOf('mediaModel.update(') < body.indexOf('mediaModel.softDelete('))) {
            out.push(
                'owned-media-featured-port.ts deletePrevious: the flag must be cleared before the soft delete'
            );
        }
        if (/state:\s*'archived'/.test(body))
            out.push('owned-media-featured-port.ts deletePrevious: archives instead of removing');
        for (const { file, fn } of [
            {
                file: 'services/accommodation/accommodation.service.ts',
                fn: 'public async setFeaturedMedia('
            },
            {
                file: 'services/venue/venue.media.ts',
                fn: 'export async function setFeaturedVenueMedia('
            },
            {
                file: 'services/experience/experience.media.ts',
                fn: 'export async function setFeaturedExperienceMedia('
            }
        ]) {
            const whole = read(file);
            const start = whole.indexOf(fn);
            if (start < 0 || !/validateCoverCandidate\(/.test(whole.slice(start, start + 2500))) {
                out.push(`${file}: ${fn} must call validateCoverCandidate`);
            }
        }
        if (!/photo\.deletedAt/.test(read('services/media/validate-cover-candidate.ts')))
            out.push('validate-cover-candidate.ts: must check photo.deletedAt');
        return out;
    }
};

/** The service-core call-site inventories. */
export const SERVICE_CORE_SITE_RULES: readonly ScannerRule[] = [
    providerCancelSites,
    featuredMediaSingleImplementation
];
