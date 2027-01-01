import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderAgreementReady } from '../../../src/services/outbox/agreement-ready-renderer.js';

const SITE = 'https://hospeda.test';
const payload = {
    agreementId: '00000000-0000-4000-8000-000000004547',
    versionId: '00000000-0000-4000-8000-000000004548',
    tradeName: 'Costa del Río',
    locale: 'es',
    accountUnclaimed: false
};

const render = (over: Record<string, unknown> = {}) => {
    const mail = renderAgreementReady({ ...payload, ...over }, SITE);
    return { subject: mail.subject, html: renderToStaticMarkup(mail.react) };
};

describe('billing.agreement-ready', () => {
    it.each([
        ['es', 'Ya podés activar tu acuerdo'],
        ['en', 'You can now activate your agreement'],
        ['pt', 'Você já pode ativar seu acordo']
    ])('renders %s with a link to My account and no token', (locale, subject) => {
        const mail = render({ locale });

        expect(mail.subject).toBe(subject);
        expect(mail.html).toContain('Costa del Río');
        expect(mail.html).toContain(`href="${SITE}/${locale}/mi-cuenta/suscripcion/"`);
        expect(mail.html).not.toContain('token');
    });

    it.each([
        ['es', 'escribinos'],
        ['en', 'contact us'],
        ['pt', 'fale conosco']
    ])('offers an unclaimed %s account no way into My account', (locale, contact) => {
        const mail = render({ locale, accountUnclaimed: true });

        expect(mail.html).not.toContain('/mi-cuenta/');
        expect(mail.html).toContain(contact);
    });

    it.each([
        ['es', 'no tenés los beneficios de ese plan ni días de gracia'],
        ['en', 'no grace days'],
        ['pt', 'não tem os benefícios desse plano nem dias de carência']
    ])('states the %s coverage gap only when a previous title ended', (locale, gap) => {
        expect(render({ locale, previousTitleEnded: true }).html).toContain(gap);
        expect(render({ locale }).html).not.toContain(gap);
        expect(render({ locale, previousTitleEnded: false }).html).not.toContain(gap);
    });

    it('refuses a malformed payload', () => {
        expect(() => render({ versionId: 'x' })).toThrow(TypeError);
        expect(() => render({ amountMinor: 1 })).toThrow(TypeError);
    });
});
