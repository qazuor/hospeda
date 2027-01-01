/**
 * Catalog-wide assertions on EmailLayout (HOS-2519 PR-3, made variant-aware by
 * HOS-2565 PR-4).
 *
 * Every scenario of every catalog entry is rendered through the preview
 * dependencies (the same pipeline the admin previewer and the inbox use) and
 * checked for:
 * - AC-4.2: `data-layout-variant` equals the entry's audience.
 * - AC-1.2: one Spanish `<html>`, the hosted isotipo with explicit `width`, the live
 *   "hospeda" wordmark, and no email-unsafe CSS or SVG.
 * - AC-2.1: no unresolved `{{...}}` placeholder and no `unsubscribe_url`.
 * - The user variant: the dark-mode metas and media block, one title row, and the
 *   footer FAQ and preferences link exactly when the reader has an account (frozen
 *   set below); without one, the help link reads "Preguntas frecuentes" and links
 *   the public FAQ page (HOS-2580 §I).
 * - The staff variant: the HOS-2519 footer brand line, light-only.
 * - AC-3.2: a non-empty text part without images or asset URLs.
 * - R-8: HTML under 90 KB (Gmail clips at 102 KB).
 */
import {
    EMAIL_FOOTER_COPY,
    EMAIL_ISOTIPO_URL,
    EMAIL_PREFERENCES_URL,
    EMAIL_PUBLIC_FAQ_URL,
    localizeEmailSiteUrl
} from '@repo/email';
import {
    EMAIL_CATALOG,
    type EmailCatalogRenderDeps,
    renderEmailCatalogScenario
} from '@repo/notifications';
import { describe, expect, it } from 'vitest';
import { buildEmailPreviewDeps } from '../../../src/services/email-preview/email-preview-deps.js';

const STAFF_FOOTER_BRAND_LINE = 'Hospeda - Turismo en el Litoral';
const MAX_HTML_BYTES = 90 * 1024;
const FORBIDDEN_IN_HTML = [
    'oklch(',
    'var(--',
    'display:flex',
    'display:grid',
    '<svg',
    '{{'
] as const;

/**
 * User mails whose reader may have no account (HOS-2565 §8.3): they pass
 * `footerLink="none"`, so no preferences or account link. Frozen: a change here is a
 * product decision, not a refactor.
 */
const NO_ACCOUNT_KEYS = [
    'auth.reset-password',
    'auth.verify-email',
    'conversation.verify',
    'conversation.access-link',
    'conversation.new-message-anon',
    'conversation.token-expiring-day15',
    'conversation.token-expiring-day25',
    'newsletter.campaign',
    'newsletter.direct-email',
    'newsletter.verify',
    'newsletter.welcome',
    'notification.alliance_claim_invite',
    'outbox.billing.agreement-link-used',
    'outbox.verticals.partner-claim-notice',
    'outbox.verticals.partner-application-rejected'
] as const;

/**
 * Scenarios of a mail whose other readers DO have an account: the customer of an agreement who
 * never activated theirs (AC-18.10, HOS-3368). Frozen like the set above.
 */
const NO_ACCOUNT_SCENARIOS: readonly string[] = [
    'outbox.account.claim-invite / en-agreement',
    'outbox.account.claim-invite / es-agreement',
    'outbox.account.claim-invite / es-agreement-listings',
    'outbox.account.claim-invite / pt-agreement',
    'outbox.billing.agreement-ready / pt',
    'outbox.billing.payment-credited / agreement-unclaimed'
];

const deps: EmailCatalogRenderDeps = buildEmailPreviewDeps({
    siteUrl: 'https://hospeda.com.ar',
    adminUrl: 'https://admin.hospeda.com.ar',
    environmentLabel: 'STAGING'
});

/**
 * Entries whose template hands the scenario's locale to the layout (HOS-3050): their
 * document language, footer, header and own-site links follow the scenario. Every
 * other entry keeps the Spanish layout even when its BODY is written in another
 * language, so adding a template here is a conscious choice.
 */
const LOCALIZED_LAYOUT_KEYS: readonly string[] = [
    'alert-digest.alerts-digest',
    'notification.ai_questions_weekly_digest',
    'notification.experience_reservation_requested',
    'notification.listing_location_exception_approved',
    'notification.listing_location_exception_rejected',
    'notification.listing_review_received',
    'notification.venue_group_joined',
    'notification.venue_reservation_requested',
    'outbox.account.access-decided',
    'outbox.account.claim-invite',
    'outbox.account.claim-operator',
    'outbox.billing.agreement-confirmed',
    'outbox.billing.agreement-features-added',
    'outbox.billing.agreement-link-used',
    'outbox.billing.agreement-price-decreased',
    'outbox.billing.agreement-ready',
    'outbox.billing.attempt-not-completed',
    'outbox.billing.manual-installment-opened',
    'outbox.billing.one-time-addon-activated',
    'outbox.billing.redundant-addons-notice',
    'outbox.billing.trial-lapsed-packs-cancelled',
    'outbox.referral.progress',
    'outbox.referral.reward-earned',
    'outbox.venue.guest-list-cancelled-by-guest',
    'outbox.venue.guest-list-cancelled-by-venue',
    'outbox.venue.guest-list-confirmed',
    'outbox.venue_event_changed',
    'outbox.venue_event_reminder',
    'outbox.venue_new_events_digest',
    'outbox.verticals.partner-application-rejected',
    'outbox.verticals.partner-claim-notice'
];

const cases = EMAIL_CATALOG.flatMap((entry) =>
    entry.scenarios.map((scenario) => {
        const layoutLocale = LOCALIZED_LAYOUT_KEYS.includes(entry.key) ? scenario.locale : 'es';
        return [entry.key, scenario.id, entry.audience, layoutLocale] as const;
    })
);

describe('email catalog: layout on every scenario (HOS-2519 PR-3, HOS-2565 PR-4)', () => {
    it('checks a non-Spanish layout for every scenario of the localized-layout entries', () => {
        const localized = cases.filter(([key]) => LOCALIZED_LAYOUT_KEYS.includes(key));
        expect(new Set(localized.map(([, , , locale]) => locale))).toEqual(
            new Set(['en', 'es', 'pt'])
        );
        // Every localized entry is checked in a non-Spanish language too.
        for (const key of LOCALIZED_LAYOUT_KEYS) {
            const locales = localized.filter(([candidate]) => candidate === key);
            expect(
                locales.some(([, , , locale]) => locale !== 'es'),
                key
            ).toBe(true);
        }
    });

    it('has a full catalog and at least one scenario per entry to check', () => {
        // Fails on an empty or truncated catalog, which would make it.each vacuous.
        expect(EMAIL_CATALOG.length).toBeGreaterThanOrEqual(120);
        expect(cases.length).toBeGreaterThanOrEqual(EMAIL_CATALOG.length);
    });

    it('names only user entries in the no-account set', () => {
        // Assert
        for (const key of NO_ACCOUNT_KEYS) {
            const entry = EMAIL_CATALOG.find((candidate) => candidate.key === key);
            expect(entry?.audience, key).toBe('user');
        }
    });

    it('names only existing scenarios in the no-account scenario set', () => {
        const names = cases.map(([key, scenarioId]) => `${key} / ${scenarioId}`);
        expect(NO_ACCOUNT_SCENARIOS.filter((name) => !names.includes(name))).toEqual([]);
    });

    it.each(
        cases
    )('%s / %s renders inside the email-safe layout', async (key, scenarioId, audience, locale) => {
        // Act
        const { html, text } = await renderEmailCatalogScenario({ key, scenarioId, deps });

        // Assert: AC-4.2
        expect(html.match(/data-layout-variant="(user|staff)"/g)).toEqual([
            `data-layout-variant="${audience}"`
        ]);

        // Assert: AC-1.2
        expect(html.match(/<html\b/g)).toHaveLength(1);
        // The document language follows the SCENARIO's locale (HOS-3050): `es` unless the
        // scenario is written in another language.
        expect(html.match(new RegExp(`<html\\b[^>]*\\blang="${locale}"`, 'g'))).toHaveLength(1);
        const isotipo = html.match(/<img\b[^>]*\bsrc="[^"]*hospeda-isotipo@2x\.png"[^>]*>/)?.[0];
        expect(isotipo, 'isotipo <img>').toBeDefined();
        expect(isotipo).toContain(`src="${EMAIL_ISOTIPO_URL}"`);
        expect(isotipo).toMatch(/\bwidth="\d+"/);
        expect(html).toMatch(/<span (class="hd-word" )?style="[^"]*">hospeda<\/span>/);
        expect(html).toContain('aria-label="Hospeda"');
        for (const forbidden of FORBIDDEN_IN_HTML) {
            expect(html, `contains ${forbidden}`).not.toContain(forbidden);
        }

        // Assert: AC-2.1
        expect(html).not.toContain('unsubscribe_url');

        // Assert: the variant
        const hasAccount =
            !(NO_ACCOUNT_KEYS as readonly string[]).includes(key) &&
            !NO_ACCOUNT_SCENARIOS.includes(`${key} / ${scenarioId}`);
        if (audience === 'user') {
            expect(html).toContain('<meta name="color-scheme" content="light dark"/>');
            expect(html.match(/prefers-color-scheme:dark/g)).toHaveLength(1);
            // The help articles sit behind the login wall: FAQ only with an account,
            // and without one the "Preguntas frecuentes" link opens the public FAQ page (§8.3).
            // The help ARTICLES only exist in Spanish, so an en/pt scenario never lists them
            // (HOS-3050); its help-center link still follows the scenario's locale.
            const listsArticles = hasAccount && locale === 'es';
            expect(html.includes('data-layout-faq="true"'), 'FAQ section').toBe(listsArticles);
            expect(html.includes(`/${locale}/mi-cuenta/ayuda/`), 'logged-in help links').toBe(
                hasAccount
            );
            if (!hasAccount) {
                // Without an account the help link opens the public FAQ page, under the
                // scenario's locale (the footer localizes it, HOS-3050).
                const faqUrl = EMAIL_PUBLIC_FAQ_URL.replace(
                    /^(https?:\/\/[^/]+)\/es\//,
                    `$1/${locale}/`
                );
                expect(html).toMatch(
                    new RegExp(
                        `href="${faqUrl}\\?utm_source=[^"]*"[^>]*data-layout-link="help-center"|data-layout-link="help-center"[^>]*href="${faqUrl}\\?`
                    )
                );
            }
            // No Spanish chrome and no /es/ own-site link in a scenario written in en/pt.
            if (locale !== 'es') {
                expect(html).not.toContain('Descubrí el Litoral');
                expect(html).not.toContain('Elegí qué correos recibís');
                expect(html).not.toMatch(/hospeda\.com\.ar\/es\//);
            }
            // Every user mail opens with ONE title row (bar + optional illustration).
            expect(html.match(/data-email-title="true"/g), 'title row').toHaveLength(1);
            expect(html.includes('data-layout-link="preferences"'), 'preferences link').toBe(
                hasAccount
            );
            expect(text.includes(EMAIL_FOOTER_COPY[locale].preferences)).toBe(hasAccount);
            if (hasAccount) {
                expect(html).toContain(
                    `href="${localizeEmailSiteUrl({ url: EMAIL_PREFERENCES_URL, locale })}?utm_source=email`
                );
            }
        } else {
            expect(html).toContain('<meta name="color-scheme" content="light"/>');
            expect(html).toContain(STAFF_FOOTER_BRAND_LINE);
            expect(html).not.toContain('data-layout-faq');
        }

        // Assert: AC-3.2
        expect(text.trim()).not.toBe('');
        expect(text).not.toContain(EMAIL_ISOTIPO_URL);
        expect(text).not.toContain('/email/');

        // Assert: R-8
        expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(MAX_HTML_BYTES);
    });

    it.each([
        ['recipient-owns-publications', 'Gestioná tus publicaciones'],
        ['recipient-partner-only', 'Gestioná tu cuenta'],
        ['recipient-tourist', 'Gestioná tu cuenta']
    ])('picks the D16 account link for scenario %s', async (scenarioId, label) => {
        // Act
        const { html } = await renderEmailCatalogScenario({
            key: 'notification.payment_success',
            scenarioId,
            deps
        });

        // Assert
        expect(html).toMatch(new RegExp(`data-layout-link="account"[^>]*>${label}</a>`));
    });
});
