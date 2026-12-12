/**
 * Copy of the assistant's self-introductions (HOS-2996) and of the quota
 * warnings (HOS-2995): the audience phrase is in every intro, and the
 * warnings reuse the cut-off wording and links.
 */
import { describe, expect, it } from 'vitest';
import {
    buildMixedQuotaWarningNotice,
    buildNotInPlanNotice,
    buildQuotaCutOffNotice,
    buildQuotaLimitReply,
    buildQuotaWarningNotice,
    buildTrialQuotaWarningNotice,
    buildUnlinkedNotice,
    WHATSAPP_AUDIENCE_PHRASE,
    WHATSAPP_AUDIENCE_SHORT,
    WHATSAPP_COPY
} from '../../src/whatsapp/copy';

const URLS = {
    addonsUrl: 'https://x.test/es/mi-cuenta/complementos/',
    plansUrl: 'https://x.test/es/alojamientos/planes/',
    panelUrl: 'https://x.test/es/mi-cuenta/asistente/'
};

describe('assistant audience phrase (HOS-2996)', () => {
    it('names who the assistant is for', () => {
        expect(WHATSAPP_AUDIENCE_PHRASE).toContain('ya publican');
        expect(WHATSAPP_AUDIENCE_PHRASE).toContain('alojamientos');
        expect(WHATSAPP_AUDIENCE_PHRASE).toContain('locales de comer y salir');
        expect(WHATSAPP_AUDIENCE_PHRASE).toContain('experiencias');
    });

    it.each([
        ['unlinked notice', buildUnlinkedNotice({ panelUrl: URLS.panelUrl })],
        ['not in plan notice', buildNotInPlanNotice({ plansUrl: URLS.plansUrl })],
        ['link welcome intro', WHATSAPP_COPY.linkWelcomeIntro],
        ['link confirmed fallback', WHATSAPP_COPY.linkConfirmed]
    ])('%s says who it is for and presents Hospedín', (_name, text) => {
        expect(text).toContain(WHATSAPP_AUDIENCE_PHRASE);
        expect(text).toContain('Hospedín');
    });

    it('the menu uses the short form, derived from the same source', () => {
        expect(WHATSAPP_AUDIENCE_PHRASE.startsWith(WHATSAPP_AUDIENCE_SHORT)).toBe(true);
        expect(WHATSAPP_COPY.menuBody).toBe(
            `Soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_SHORT}. ¿En qué te ayudo? Elegí un tema y te muestro lo que puedo hacer.`
        );
        expect(WHATSAPP_COPY.menuBody).not.toContain('alojamientos');
    });

    it.each([
        ['unlinked notice', buildUnlinkedNotice({ panelUrl: URLS.panelUrl })],
        ['not in plan notice', buildNotInPlanNotice({ plansUrl: URLS.plansUrl })],
        ['link welcome intro', WHATSAPP_COPY.linkWelcomeIntro],
        ['link confirmed fallback', WHATSAPP_COPY.linkConfirmed],
        ['menu body', WHATSAPP_COPY.menuBody]
    ])('%s names Hospeda only once', (_name, text) => {
        expect(text.match(/Hospeda\b/g)).toHaveLength(1);
    });

    it('keeps the unlinked notice pointing at the panel', () => {
        expect(buildUnlinkedNotice({ panelUrl: URLS.panelUrl })).toContain(URLS.panelUrl);
    });

    it('keeps the menu body within the 1024-character Meta limit', () => {
        expect(WHATSAPP_COPY.menuBody.length).toBeLessThanOrEqual(1024);
    });
});

describe('quota warnings (HOS-2995)', () => {
    it('the monthly warning offers add-ons, plans and panel, without the old framing', () => {
        const text = buildQuotaWarningNotice({ used: 240, limit: 300, ...URLS });

        expect(text).toContain('240 de las 300');
        expect(text).toContain(URLS.addonsUrl);
        expect(text).toContain(URLS.plansUrl);
        expect(text).toContain(URLS.panelUrl);
        expect(text).not.toContain('mes que viene');
    });

    it('reuses the cut-off wording for the add-on and plan offer', () => {
        const offer = 'sumar más consultas en tus complementos';
        expect(buildQuotaWarningNotice({ used: 1, limit: 1, ...URLS })).toContain(offer);
        expect(buildQuotaCutOffNotice(URLS)).toContain(offer);
    });

    it('the trial warning offers plans and panel but no add-ons', () => {
        const text = buildTrialQuotaWarningNotice({
            used: 40,
            limit: 50,
            plansUrl: URLS.plansUrl,
            panelUrl: URLS.panelUrl
        });

        expect(text).toContain('de tu prueba');
        expect(text).toContain(URLS.plansUrl);
        expect(text).toContain(URLS.panelUrl);
        expect(text).not.toContain(URLS.addonsUrl);
        expect(text).not.toContain('complementos');
    });
});

describe('mixed 80% warning (HOS-2995)', () => {
    const base = { used: 40, limit: 50, remaining: 10, ...URLS };

    it('with monthly quota left it offers add-ons, plans and panel', () => {
        expect(buildMixedQuotaWarningNotice({ ...base, monthlyHasQuota: true })).toBe(
            `Ojo: ya usaste 40 de tus 50 consultas de WhatsApp. Te quedan 10. Para no quedarte sin respuesta, podés sumar más consultas en tus complementos (${URLS.addonsUrl}) o pasarte a un plan con más (${URLS.plansUrl}). Mientras tanto podés gestionar todo desde tu panel (${URLS.panelUrl}).`
        );
    });

    it('without monthly quota it offers the trial plans and the panel, no add-ons', () => {
        const text = buildMixedQuotaWarningNotice({ ...base, monthlyHasQuota: false });

        expect(text).toBe(
            `Ojo: ya usaste 40 de tus 50 consultas de WhatsApp. Te quedan 10. Para seguir usándome después, mirá los planes que lo incluyen: ${URLS.plansUrl}. Mientras tanto podés gestionar todo desde tu panel (${URLS.panelUrl}).`
        );
        expect(text).not.toContain(URLS.addonsUrl);
    });
});

describe('texts frozen against origin/staging (HOS-2995)', () => {
    it('the monthly cut-off notice is unchanged', () => {
        expect(buildQuotaCutOffNotice(URLS)).toBe(
            `Llegaste al límite de consultas de WhatsApp de este mes. Para seguir usándome, podés sumar más consultas en tus complementos (${URLS.addonsUrl}) o pasarte a un plan con más (${URLS.plansUrl}). Mientras tanto podés gestionar todo desde tu panel (${URLS.panelUrl}).`
        );
    });

    it('the monthly limit reply is unchanged', () => {
        expect(buildQuotaLimitReply(URLS)).toBe(
            `Ya llegaste al límite de consultas de WhatsApp de este mes, así que no puedo responderte esto. Podés sumar más en tus complementos (${URLS.addonsUrl}) o ver los planes (${URLS.plansUrl}). Tu panel: ${URLS.panelUrl}.`
        );
    });
});
