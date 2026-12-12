/**
 * Copy of the assistant's self-introductions (HOS-2996) and of the quota
 * warnings (HOS-2995): the audience phrase is in every intro, and the
 * warnings reuse the cut-off wording and links.
 */
import { describe, expect, it } from 'vitest';
import {
    buildNotInPlanNotice,
    buildQuotaCutOffNotice,
    buildQuotaWarningNotice,
    buildTrialQuotaWarningNotice,
    buildUnlinkedNotice,
    WHATSAPP_AUDIENCE_PHRASE,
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
        ['link confirmed fallback', WHATSAPP_COPY.linkConfirmed],
        ['menu body', WHATSAPP_COPY.menuBody]
    ])('%s says who it is for and presents Hospedín', (_name, text) => {
        expect(text).toContain(WHATSAPP_AUDIENCE_PHRASE);
        expect(text).toContain('Hospedín');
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
