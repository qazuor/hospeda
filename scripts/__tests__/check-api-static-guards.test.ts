/**
 * @fileoverview Non-vacuity tests for `scripts/check-api-static-guards.ts` (HOS-2808 T-7.2,
 * AC-F7-3).
 *
 * Every rule gets two fixtures:
 *
 * - passing: the real repository, which must be clean for that rule;
 * - failing: the real repository with ONE overlaid change (a replaced, appended or added
 *   file) that reintroduces the defect the rule exists for. The change must apply: a
 *   `from` that no longer occurs in its file fails the test, so a fixture cannot go stale
 *   and pass for the wrong reason.
 *
 * A rule that scans a directory also fails when that directory is absent (it throws, as
 * the ported `readdirSync` did) or present but emptied of files (a scan floor), so a moved
 * or emptied tree cannot pass with nothing checked.
 *
 * The inline cases the deleted vitest files carried for their detectors are kept in
 * `check-api-static-guards.helpers.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSourceTree, createTreeCache } from '../api-static-guards/core';
import { API_STATIC_RULES, run } from '../check-api-static-guards';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const ROOT = resolve(import.meta.dirname, '../..');
const CACHE = createTreeCache();
const A = 'apps/api/src';
const R = 'apps/api/src/routes';

/** One overlaid change. */
type Mutation =
    | { readonly file: string; readonly from: string | RegExp; readonly to: string }
    | { readonly file: string; readonly append: string }
    | { readonly add: string; readonly content: string };

/** Each rule's failing fixture. */
const FAILING: Readonly<Record<string, Mutation>> = {
    'auth-partner-claim-hook': {
        file: `${A}/lib/auth.ts`,
        from: /claimPartnerOnEmailVerification\(/,
        to: 'claimLater('
    },
    'auth-cookie-prefix-wiring': {
        file: `${A}/lib/auth-base-options.ts`,
        from: 'cookiePrefix: input.cookiePrefix,',
        to: "cookiePrefix: 'x',"
    },
    'auth-schema-validation': {
        add: 'apps/web/src/lib/role-reader.ts',
        content: 'export const r = (user: { role: string }) => user.role;\n'
    },
    'auth-handler-lockout-gate': {
        file: `${A}/routes/auth/handler.ts`,
        from: /shouldCountAuthAttempt\(\{\s*status:\s*response\.status\s*\}\)/,
        to: 'response.status !== 429'
    },
    'email-assets-registration': {
        file: `${A}/index.ts`,
        from: /configureEmailAssets\(/,
        to: 'skip('
    },
    'calendar-revocation-port-registration': {
        file: `${A}/index.ts`,
        from: /setCalendarConnectionRevocationPort\(\s*calendarConnectionRevocationAdapter\s*\)/,
        to: 'setCalendarConnectionRevocationPort(undefined)'
    },
    'email-sender-deployment-marker': {
        add: `${A}/utils/bad-mail.ts`,
        content: "import { sendEmail } from '@repo/email';\nexport const x = sendEmail;\n"
    },
    'lead-intake-wiring': {
        file: `${R}/alliance/public/create-lead.ts`,
        from: /createAllianceLeadIntakeNotifyPort/g,
        to: 'createNothing'
    },
    'effective-set-coverage-invalidation': {
        file: `${A}/index.ts`,
        from: /subscribeEffectiveSetCoverageInvalidation\s*\(/g,
        to: '// subscribeEffectiveSetCoverageInvalidation('
    },
    'featured-sync-listener': {
        file: `${A}/index.ts`,
        from: /subscribeListingFeaturedSync\s*\(/g,
        to: '// subscribeListingFeaturedSync('
    },
    'zod-barrel': {
        add: `${A}/utils/bad-zod.ts`,
        content: `import { z } from '@hono/${'zod-openapi'}';\n`
    },
    'app-import-timeout': {
        add: 'apps/api/test/bad.test.ts',
        content: "it('x', async () => {\n    await import('../src/app');\n});\n"
    },
    'mercadopago-ports-callers': {
        file: `${R}/webhooks/mercadopago.ts`,
        from: /collector\.discard\(\)/g,
        to: 'collector.keep()'
    },
    'one-time-charge-no-clock': {
        add: 'packages/service-core/src/bad.ts',
        content: 'provider.charge({});\n'
    },
    'payment-provider-traffic-class': {
        add: `${A}/bad-provider.ts`,
        content:
            "import { defaultPaymentProvider } from './utils/payment-provider';\nexport const p = defaultPaymentProvider();\n"
    },
    'chargeback-detection-wiring': {
        add: `${A}/bad.ts`,
        content: 'createChargebackDetection();\n'
    },
    'plan-change-succession-wiring': {
        file: `${R}/webhooks/mercadopago-ports.ts`,
        append: '\nconst unimplementedSuccessionCloser = 1;\n'
    },
    'provider-watch-admin-gate': {
        file: `${R}/provider-watch/admin/index.ts`,
        from: /checkAuthorizedAmount\(/g,
        to: 'skipAmount('
    },
    'listing-publication-ports-completeness': {
        file: `${A}/utils/listing-publication/ports.ts`,
        from: 'async readIncompleteListingIds(input)',
        to: 'async readIncompleteListingIds(_input)'
    },
    'accommodation-import-access-ports': {
        file: `${A}/utils/listing-access/accommodation-import-access-ports.ts`,
        append: '\n// from(subscriptions)\n'
    },
    'agreement-staff-gate-declared': {
        file: `${R}/billing-subscription/admin/plan-change.ts`,
        from: 'assertAgreementStaffAccess({ actor, subject: found.row });',
        to: ''
    },
    'listing-moderation-permission': {
        file: `${R}/venue/admin/moderate.ts`,
        append: '\n// VENUE_MODERATION_CHANGE\n'
    },
    'listing-admin-action-parity': {
        file: 'apps/admin/src/features/listing/config/listing-moderation-actions.ts',
        from: /LISTING_EDIT_STATES\s*=\s*\[/,
        to: 'LISTING_EDIT_STATES = [PublicationStatusEnum.ZZZ_FAKE, '
    },
    'content-edit-gate-coverage': {
        file: `${R}/accommodation/protected/update.ts`,
        append: '\nrequireLiveSubscription();\n'
    },
    'listing-content-call': {
        file: `${R}/accommodation/admin/patch.ts`,
        append: '\naccommodationService.update(x);\n'
    },
    'email-unverified-declarations': {
        add: `${R}/zz/protected/bad.ts`,
        content:
            "export const r = {\n    method: 'post',\n    listingAccess: { operation: 'DELETE' },\n};\n"
    },
    'protected-get-write-permission': {
        add: `${R}/zz/protected/bad.ts`,
        content: "    method: 'get',\nPermissionEnum.ACCOMMODATION_UPDATE_ANY;\n"
    },
    'listing-faq-visibility': {
        add: `${R}/venue/public/bad.ts`,
        content: 'const result = await venueService.getById(actor, id);\nreturn result;\n'
    },
    'remove-media-deletes-asset': {
        add: `${R}/venue/protected/bad.ts`,
        content: 'removeVenueMedia(x);\n'
    },
    'faq-payload-schema': {
        file: `${R}/venue/admin/addFaq.ts`,
        from: /requestBody:\s*\w+/,
        to: 'requestBody: PlainFaqCreatePayloadSchema'
    },
    'entity-qr-purpose': {
        file: `${R}/venue/protected/brochure.ts`,
        from: 'QrCodePurposeEnum.BROCHURE',
        to: 'QrCodePurposeEnum.LISTING'
    },
    'listing-qr-sheet-no-entitlement-gate': {
        file: `${R}/venue/protected/qrSheet.ts`,
        append: '\nrequireEntitlement();\n'
    },
    'rich-description-strip': {
        file: `${R}/accommodation/protected/list.ts`,
        from: /stripRichDescriptionFields/g,
        to: 'keepRichDescriptionFields'
    },
    'isverified-badge-gate': {
        file: `${R}/accommodation/public/similar.ts`,
        from: /projectPublicAccommodation(?:s|Page)\s*\(/g,
        to: 'noProjection('
    },
    'coverage-step-coverage': {
        add: `${R}/venue/protected/newWrite.ts`,
        content: "export const r = { method: 'post' };\n"
    },
    'public-review-overall-rating': {
        file: `${R}/venue/public/getReviews.ts`,
        from: /overallRating:\s*true/,
        to: 'overallRating: false'
    },
    'public-review-readers': { add: `${R}/zz/public/bad.ts`, content: 'venueReviews;\n' },
    'public-list-no-contact-info': {
        file: `${R}/experience/public/list.ts`,
        from: /ExperiencePublicListItemSchema/g,
        to: 'ExperiencePublicSchema'
    },
    'venue-public-reads-gate-menu-file': {
        file: `${R}/venue/public/list.ts`,
        from: /\bprojectPublicListings\b/g,
        to: 'projectNothing'
    },
    'public-read-floor-coverage': {
        add: `${R}/post/public/bad.ts`,
        content: 'postService.someUnflooredRead(actor);\n'
    },
    'existence-disclosure': {
        add: `${R}/zz/bad.ts`,
        content: 'if (row.ownerId !== actor.id) {\n    throw new HTTPException(403);\n}\n'
    },
    'no-cache-ttl-route-option': { add: `${A}/bad.ts`, content: `const ${'cache'}TTL = 1;\n` },
    'utm-only-through-helper': {
        add: `${A}/bad.ts`,
        content: `const u = '${['utm', 'source'].join('_')}=x';\n`
    },
    'cached-public-routes-guest-actor': {
        add: `${R}/event/public/bad.ts`,
        content: 'getActorFromContext(c);\n'
    },
    'protected-routes-resolve-session-actor': {
        add: `${R}/zz/protected/bad.ts`,
        content: 'createGuestActor();\n'
    },
    'partner-empty-presence-gate': {
        file: `${A}/services/partner-presence/partner-presence-emptying.service.ts`,
        append: '\nPARTNER_MANAGE;\n'
    },
    'partner-billing-setup-gate': {
        file: `${R}/partners/admin/billing-setup.ts`,
        append: '\nPARTNER_MANAGE;\n'
    },
    'partner-presence-moderation-gate': {
        add: 'packages/db/src/bad.ts',
        content: 'x.setPresenceModerated(1);\n'
    },
    'partner-role-never-revoked': {
        add: 'packages/service-core/src/bad.ts',
        content: 'revokeRole({ role: RoleEnum.PARTNER_OWNER });\n'
    },
    'partner-stats-gates': {
        file: `${R}/partners/protected/mine-stats.ts`,
        append: '\nconst x = { requiredPermissions: [] };\n'
    },
    'partner-link-claim-constant-time': {
        file: `${A}/services/partner-application/partner-link-claim.service.ts`,
        from: /timingSafeEqual/g,
        to: 'equals'
    },
    'whatsapp-link-service-no-contact-info': {
        file: `${A}/whatsapp/linking/link-service.ts`,
        append: '\nconst mobilePhone = 1;\n'
    },
    'host-trade-usage-endpoint-shape': {
        file: `${R}/host-trade/protected/usage-transitions.ts`,
        from: /export const protectedConfirmUsageRoute = \w+\(\{/,
        to: '$&\n    requiredPermissions: [],'
    },
    'admin-list-search-schema': {
        add: `${R}/zz/admin/bad.ts`,
        content: 'const svc = new SponsorshipLevelService(ctx);\nsvc.adminList(actor, query);\n'
    },
    'ai-context-no-video': {
        add: `${A}/services/ai-context/bad.ts`,
        content: 'const video = 1;\n'
    },
    'list-promotions-vertical-agnostic': {
        add: `${A}/mcp/tools/promotion/bad.ts`,
        content: 'const x = VerticalEnum.VENUE;\n'
    },
    'ai-quota-month-argentina': {
        add: 'packages/ai-core/src/bad.ts',
        content: 'const m = now.getUTCMonth();\n'
    },
    'ai-usage-chat-consumer': { add: `${A}/bad.ts`, content: 'recordAiUsage({});\n' },
    'ai-quota-enforcement': {
        file: `${R}/ai/protected/chat.ts`,
        append: '\ncreateAiQuotaMiddleware();\n'
    }
};

/** The overlay for one mutation; throws when a replacement does not apply. */
function overlay(mutation: Mutation): ReadonlyMap<string, string> {
    if ('add' in mutation) return new Map([[mutation.add, mutation.content]]);
    const original = readFileSync(resolve(ROOT, mutation.file), 'utf8');
    if ('append' in mutation) return new Map([[mutation.file, original + mutation.append]]);
    const changed = original.replace(mutation.from, mutation.to);
    if (changed === original)
        throw new Error(`fixture is stale: ${String(mutation.from)} not found in ${mutation.file}`);
    return new Map([[mutation.file, changed]]);
}

const ruleById = new Map(API_STATIC_RULES.map((rule) => [rule.id, rule]));

describe('check-api-static-guards', () => {
    it('has unique rule ids and one failing fixture per rule', () => {
        expect(ruleById.size).toBe(API_STATIC_RULES.length);
        expect(Object.keys(FAILING).sort()).toEqual([...ruleById.keys()].sort());
    });

    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:api-static-guards' }))(
        'passes over the real repository (every rule clean)',
        () => {
            const { exitCode, results, output } = run({ root: ROOT, cache: CACHE });
            expect(
                results.filter((result) => result.violations.length > 0),
                output
            ).toEqual([]);
            expect(exitCode).toBe(0);
        }
    );

    it.each(Object.entries(FAILING))('%s fails on its fixture and names itself', (id, mutation) => {
        const rule = ruleById.get(id);
        expect(rule, `unknown rule ${id}`).toBeDefined();
        if (!rule) return;
        const { exitCode, results, output } = run({
            root: ROOT,
            cache: CACHE,
            rules: [rule],
            overrides: overlay(mutation)
        });
        expect(exitCode).toBe(1);
        expect(results[0]?.violations.length ?? 0).toBeGreaterThan(0);
        // Caught by the predicate, not by a crash on the fixture.
        expect(output).not.toContain('the rule threw');
        expect(output).toContain(`FAIL ${id}`);
    });

    it('reports a rule that throws as a violation of that rule', () => {
        const rule = ruleById.get('auth-partner-claim-hook');
        if (!rule) throw new Error('rule missing');
        const { exitCode, output } = run({
            root: ROOT,
            cache: CACHE,
            rules: [rule],
            overrides: new Map([[`${A}/lib/auth.ts`, null]])
        });
        expect(exitCode).toBe(1);
        expect(output).toContain('the rule threw');
    });

    /**
     * Rules that scan a directory, each with the directory whose loss must fail it. A `null`
     * on the directory itself hides it (absent); a `null` on each file under it leaves the
     * directory in place with no file in it (emptied).
     */
    const SCANNED_DIRS: readonly (readonly [string, string])[] = [
        ['ai-context-no-video', `${A}/services/ai-context`],
        ['listing-moderation-permission', `${R}/partners`],
        ['app-import-timeout', 'apps/api/test'],
        ['zod-barrel', 'apps/api/test'],
        ['no-cache-ttl-route-option', A],
        ['cached-public-routes-guest-actor', `${R}/post/public`]
    ];

    /** The overlay that nulls every file under `dir` and keeps the directory. */
    const emptied = (dir: string): ReadonlyMap<string, null> =>
        new Map(
            createSourceTree({ root: ROOT, cache: CACHE })
                .walk({ dir })
                .map((f) => [f, null])
        );

    /** Runs one rule over an overlay. */
    const runRule = (id: string, overrides: ReadonlyMap<string, string | null>) => {
        const rule = ruleById.get(id);
        if (!rule) throw new Error(`unknown rule ${id}`);
        return run({ root: ROOT, cache: CACHE, rules: [rule], overrides });
    };

    it.each(SCANNED_DIRS)('%s fails when %s is absent', (id, dir) => {
        const tree = createSourceTree({ root: ROOT, overrides: new Map([[dir, null]]) });
        expect(() => tree.walk({ dir })).toThrow('directory does not exist');
        const { exitCode, output } = runRule(id, new Map([[dir, null]]));
        expect(exitCode).toBe(1);
        expect(output).toContain(`FAIL ${id}`);
        expect(output).toContain(`${dir}: directory does not exist`);
    });

    it.each(SCANNED_DIRS)('%s fails when %s is emptied of files', (id, dir) => {
        const overrides = emptied(dir);
        expect(overrides.size).toBeGreaterThan(0);
        const tree = createSourceTree({ root: ROOT, cache: CACHE, overrides });
        expect(tree.walk({ dir })).toEqual([]);
        const { exitCode, output } = runRule(id, overrides);
        expect(exitCode).toBe(1);
        expect(output).toContain(`FAIL ${id}`);
        expect(output).not.toContain('the rule threw');
        expect(output).toContain(`${dir}: only 0 file(s) scanned`);
    });

    it('cached-public-routes-guest-actor fails on one emptied family while the total holds', () => {
        const overrides = emptied(`${R}/attraction/public`);
        const { exitCode, results, output } = runRule(
            'cached-public-routes-guest-actor',
            overrides
        );
        expect(exitCode).toBe(1);
        expect(results[0]?.violations).toEqual([
            `${R}/attraction/public: only 0 file(s) scanned, expected >= 1`
        ]);
        expect(output).not.toContain('cached public handlers found');
    });

    it('an optional walk returns nothing for an absent directory instead of throwing', () => {
        const tree = createSourceTree({ root: ROOT, overrides: new Map([[`${A}/routes`, null]]) });
        expect(tree.walk({ dir: `${A}/routes`, optional: true })).toEqual([]);
        expect(tree.exists(`${A}/routes/index.ts`)).toBe(false);
        expect(() => tree.subdirs(`${A}/routes`)).toThrow('directory does not exist');
    });
});
