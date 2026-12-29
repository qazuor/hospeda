/** B3 UI (B3.md:1045-1053); source tests for the protected checkout route. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const indexSrc = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/suscriptores/checkout/index.astro'),
    'utf8'
);

describe('signup checkout page — B3 UI (B3.md:1045-1053)', () => {
    it('uses the validated selected vertical for the summary and plans return link', () => {
        expect(indexSrc).toContain('SignupNoticeResponseSchema.safeParse(result.data)');
        expect(indexSrc).toContain('vertical = parsed.data.vertical');
        expect(indexSrc).toContain('plansPathForVertical({ vertical })');
        expect(indexSrc).toContain('vertical={vertical}');
    });
    it('hands the unconfirmed charge of the notice to the form', () => {
        expect(indexSrc).toContain(
            'unconfirmedCharge = resolveSignupUnconfirmedCharge({ result })'
        );
        expect(indexSrc).toContain('unconfirmedCharge={unconfirmedCharge}');
    });
    it('keeps the role-aware redirect for a missing or invalid option', () => {
        expect(indexSrc).toContain('parseSignupOptionId({ search: Astro.url.search })');
        expect(indexSrc).toContain('if (!optionId)');
        expect(indexSrc).toContain(
            'resolveSubscriptionPlansPath({ permissions: user?.permissions ?? [] })'
        );
        expect(indexSrc).toContain('status: 302');
    });

    it('sets private no-store on the redirect, login, and rendered page responses', () => {
        expect(indexSrc.match(/'Cache-Control': 'private, no-store'/g)).toHaveLength(2);
        expect(indexSrc).toContain(
            "Astro.response.headers.set('Cache-Control', 'private, no-store')"
        );
    });

    it('requires a session for a valid option and preserves the full return URL', () => {
        expect(indexSrc).toContain('requestHasSessionCookie(cookieHeader)');
        expect(indexSrc).toContain('parseSessionUser({ cookieHeader })');
        expect(indexSrc).toContain('if (!user)');
        expect(indexSrc).toContain(
            'buildLoginRedirect({ locale, currentUrl: Astro.url.pathname + Astro.url.search })'
        );
    });

    it('TEST:1730:5b passes the account email to the checkout island', () => {
        expect(indexSrc).toContain('Astro.locals.locale');
        expect(indexSrc).not.toContain('Astro.params.lang');
        expect(indexSrc).toContain('<SignupCheckout');
        expect(indexSrc).toContain('trialNotice={trialNotice}');
        expect(indexSrc).toContain('touristVipNotice={touristVipNotice}');
        expect(indexSrc).toContain('pendingAttempt={pendingAttempt}');
        expect(indexSrc).toContain('resolveSignupPendingAttempt({ result })');
        expect(indexSrc).toContain('accountEmail={user.email}');
        expect(indexSrc).toContain('billingSubscriptionApi.signupNotice');
        expect(indexSrc).toContain('noindex={true}');
        expect(indexSrc).toContain('canonical={canonicalUrl}');
        expect(indexSrc).toContain("t('billing.checkout.signup.title')");
    });
});

// -----------------------------------------------------------------------
// back_url target (HOS-1979)
//
// The Mercado Pago `back_url` used to point at the site origin / a never-built
// `/billing/return` page (the old "orphan back_url" pin). The API now sends the payer to
// `/{lang}/mi-cuenta/suscripcion/?subscription=<id>`, so that page must exist and the
// orphan one must stay absent.
// -----------------------------------------------------------------------

describe('back_url target: mi-cuenta/suscripcion is the return screen', () => {
    it('mounts the subscription page the API back_url points to', () => {
        const target = resolve(
            __dirname,
            '../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'
        );
        expect(existsSync(target)).toBe(true);
    });

    it('still has no /[lang]/billing/return.astro page', () => {
        const localized = resolve(__dirname, '../../src/pages/[lang]/billing/return.astro');
        expect(existsSync(localized)).toBe(false);
    });
});
