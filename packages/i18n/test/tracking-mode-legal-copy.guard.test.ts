/**
 * @file tracking-mode-legal-copy.guard.test.ts
 * @description HOS-3216 (D-3, D-4): the legal texts are true in BOTH analytics
 * tracking modes. The neutral text (what the cached SSR HTML carries) never
 * promises that nothing is measured without consent; the `all` text says
 * plainly that every visit is measured whatever the visitor chose, that the
 * account identifier may be linked, that there is no opt-out, and that consent
 * only governs recordings and heatmaps; the `consent` text keeps the original
 * "without consent" promise.
 *
 * Locale files are imported as modules: `test/setup.ts` stubs `node:fs` reads
 * under `locales/`, so an fs-based read would inspect a stub.
 */

import { describe, expect, it } from 'vitest';

type Notice = { readonly neutral?: string; readonly consent?: string; readonly all?: string };
type LegalFile = { readonly trackingMode?: Notice };
type ConsentFile = {
    readonly categories?: {
        readonly analytics?: {
            readonly description?: string;
            readonly descriptionAllMode?: string;
        };
    };
};

const MODULES = import.meta.glob<LegalFile & ConsentFile>(
    '../src/locales/*/{cookies,privacy,cookieConsent}.json',
    { eager: true, import: 'default' }
);

const LOCALES = ['es', 'en', 'pt'] as const;
const FILES = ['cookies', 'privacy'] as const;
const file = (locale: string, name: string) => MODULES[`../src/locales/${locale}/${name}.json`];

/** What the `all` text must state, per locale. */
const ALL_MODE: Readonly<Record<(typeof LOCALES)[number], readonly RegExp[]>> = {
    es: [
        /cada visita/,
        /aceptes o no/,
        /identificador interno de tu cuenta/,
        /nunca a tu email/,
        /no hay una opción para excluirte/,
        /rige solo las grabaciones de sesión y los mapas de calor/
    ],
    en: [
        /every visit/,
        /whether or not you accept/,
        /account’s internal identifier/,
        /never to your email/,
        /no option to exclude yourself/,
        /only governs session recordings and heatmaps/
    ],
    pt: [
        /cada visita/,
        /aceitando ou não/,
        /identificador interno da sua conta/,
        /nunca ao seu e-mail/,
        /não há uma opção para se excluir/,
        /rege apenas as gravações de sessão e os mapas de calor/
    ]
};

/** The original promise the `consent` text keeps. */
const CONSENT_PROMISE: Readonly<
    Record<(typeof LOCALES)[number], Readonly<Record<(typeof FILES)[number], RegExp>>>
> = {
    es: { cookies: /Sin ese consentimiento/, privacy: /sin tu consentimiento/ },
    en: { cookies: /Without that consent/, privacy: /without your consent/ },
    pt: { cookies: /Sem esse consentimento/, privacy: /sem o seu consentimento/ }
};

describe('tracking mode legal copy (HOS-3216)', () => {
    for (const locale of LOCALES) {
        for (const name of FILES) {
            describe(`${locale}/${name}.json`, () => {
                const notice = file(locale, name)?.trackingMode;

                it('carries the neutral, consent and all texts', () => {
                    expect(notice?.neutral, 'neutral').toBeTruthy();
                    expect(notice?.consent, 'consent').toBeTruthy();
                    expect(notice?.all, 'all').toBeTruthy();
                });

                it('all: states every visit is measured, the id link, no opt-out and the consent scope', () => {
                    for (const pattern of ALL_MODE[locale]) {
                        expect(notice?.all).toMatch(pattern);
                    }
                });

                it('all: never suggests an opt-out control exists', () => {
                    expect(notice?.all).not.toMatch(
                        /GPC|Do Not Track|DNT|darte de baja|unsubscribe link|cancelar la suscripción|desativar/i
                    );
                });

                it('consent: keeps the "without consent" promise', () => {
                    expect(notice?.consent).toMatch(CONSENT_PROMISE[locale][name]);
                });

                it('neutral: is true in both modes (no promise of "only with consent")', () => {
                    expect(notice?.neutral).not.toMatch(CONSENT_PROMISE[locale][name]);
                    expect(notice?.neutral).toMatch(/Umami/);
                    expect(notice?.neutral).toMatch(/Cloudflare Web Analytics/);
                });
            });
        }

        it(`${locale}/cookieConsent.json: the all-mode banner text discloses measurement without choice`, () => {
            const analytics = file(locale, 'cookieConsent')?.categories?.analytics;
            expect(analytics?.description, 'description').toBeTruthy();
            expect(analytics?.descriptionAllMode, 'descriptionAllMode').toBeTruthy();
            expect(analytics?.descriptionAllMode).not.toBe(analytics?.description);
            expect(analytics?.descriptionAllMode).toMatch(/Umami/);
            expect(analytics?.descriptionAllMode).toMatch(ALL_MODE[locale][1] as RegExp);
            expect(analytics?.descriptionAllMode).toMatch(ALL_MODE[locale][4] as RegExp);
        });
    }
});
