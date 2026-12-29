/**
 * The presentations print the plans and add-ons the catalog sells (visual review P-021 to P-023,
 * P-032, P-033, P-221, P-222): they used to carry typed-in figures that no longer matched.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PlanCellSource } from '../../../src/components/billing/plan-comparison-rows';
import { resolvePresentationAddons } from '../../../src/lib/presentacion/addon-table';
import {
    PRESENTATION_PLAN_ROWS,
    type PresentationVertical,
    publishedListingsText,
    resolvePresentationCell
} from '../../../src/lib/presentacion/plan-table';

const plan = (over: Partial<PlanCellSource> = {}): PlanCellSource => ({
    slug: 'any-plan',
    limits: {},
    entitlements: [],
    ...over
});

const cellOf = (vertical: PresentationVertical, label: string, source: PlanCellSource) => {
    const row = PRESENTATION_PLAN_ROWS[vertical].find((entry) => entry.label.includes(label));
    if (!row) throw new Error(`No row ${label}`);
    return resolvePresentationCell({ row, plan: source }).text;
};

describe('presentation plan table', () => {
    it('prints the quota of each plan, so the AI chat is not a Premium-only feature (P-023)', () => {
        const key = LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH;
        const texts = [50, 250, 1250].map((value) =>
            cellOf('venue', 'chat', plan({ limits: { [key]: value } }))
        );
        expect(texts).toEqual(['50', '250', '1250']);
    });

    it('shows the events a plan allows, and a dash without them (P-022)', () => {
        const key = LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS;
        expect(cellOf('venue', 'agenda', plan({ limits: { [key]: 1 } }))).toBe('1');
        expect(cellOf('venue', 'agenda', plan())).toBe('—');
    });

    it('never prints a feature that is not built as included (P-032)', () => {
        const granted = plan({
            entitlements: [EntitlementKeyEnum.PRIORITY_SUPPORT, EntitlementKeyEnum.CUSTOM_BRANDING]
        });
        expect(cellOf('accommodation', 'Atención prioritaria', granted)).toBe('próximamente');
        expect(cellOf('accommodation', 'identidad visual', granted)).toBe('próximamente');
        expect(cellOf('accommodation', 'identidad visual', plan())).toBe('—');
    });

    it('keeps text improvements and chat as two separate quotas (P-222)', () => {
        const source = plan({
            limits: {
                [LimitKeyEnum.MAX_AI_TEXT_IMPROVE_PER_MONTH]: 7,
                [LimitKeyEnum.MAX_AI_CHAT_PER_MONTH]: 9
            }
        });
        expect(cellOf('accommodation', 'Mejoras de texto', source)).toBe('7');
        expect(cellOf('accommodation', 'chat', source)).toBe('9');
    });

    it('says «complemento» only when the catalog sells it', () => {
        const key = EntitlementKeyEnum.FEATURED_LISTING;
        expect(cellOf('accommodation', 'destacado', plan({ addonEntitlements: [key] }))).toBe(
            'complemento'
        );
        expect(cellOf('accommodation', 'destacado', plan())).toBe('—');
    });

    it('writes how many listings the plans publish, or nothing without a catalog', () => {
        const plans = [1, 5, 10].map((value) =>
            plan({ limits: { [LimitKeyEnum.MAX_EXPERIENCES]: value } })
        );
        expect(publishedListingsText({ plans, vertical: 'experience' })).toBe('1, 5 o 10');
        expect(publishedListingsText({ plans: [], vertical: 'experience' })).toBeNull();
    });
});

describe('presentation row keys', () => {
    it.each([
        ['venue', 'La carta: cargada', EntitlementKeyEnum.MANAGE_VENUE_MENU],
        ['venue', 'El menú del día', EntitlementKeyEnum.MANAGE_VENUE_DAILY_SPECIAL],
        ['venue', 'Una foto por cada ítem', EntitlementKeyEnum.MENU_ITEM_PHOTOS],
        ['venue', 'inglés y en portugués', EntitlementKeyEnum.MULTILINGUAL_VENUE_MENU],
        ['venue', 'El QR de la mesa', EntitlementKeyEnum.MENU_QR_SCAN_METRICS],
        ['venue', 'reserva de mesa', EntitlementKeyEnum.VENUE_RESERVATIONS],
        ['experience', 'Salidas programadas', EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES],
        ['experience', 'Certificado', EntitlementKeyEnum.ISSUE_EXPERIENCE_CERTIFICATE],
        ['experience', 'cómo llegar', EntitlementKeyEnum.MANAGE_EXPERIENCE_DIRECTIONS]
    ] as const)('%s «%s» follows its own entitlement only', (vertical, label, key) => {
        const others = Object.values(EntitlementKeyEnum).filter((entry) => entry !== key);
        expect(cellOf(vertical, label, plan({ entitlements: [key] }))).toBe('sí');
        expect(cellOf(vertical, label, plan({ entitlements: others }))).toBe('—');
    });
});

describe('PresentationPlanTable without a catalog', () => {
    // Vitest cannot render `.astro` here, so this reads the source.
    it('links to the prices and marks the response degraded, so the edge does not keep it', () => {
        const source = readFileSync(
            resolve(__dirname, '../../../src/components/presentacion/PresentationPlanTable.astro'),
            'utf8'
        );
        expect(source).toContain(
            'if (plans.length === 0) markResponseDegraded({ locals: Astro.locals });'
        );
        expect(source).toMatch(/plans\.length === 0 \? \([\s\S]*?href=\{pricingUrl\}/);
    });
});

describe('presentation add-ons', () => {
    it('lists only what the catalog sells, with its amounts', () => {
        const addons = resolvePresentationAddons({
            vertical: 'venue',
            plans: [
                plan({
                    addonEntitlements: [EntitlementKeyEnum.FEATURED_EVENT],
                    addonLimits: [LimitKeyEnum.MAX_PHOTOS_PER_VENUE, LimitKeyEnum.MAX_VENUES],
                    addonLimitIncrements: {
                        [LimitKeyEnum.MAX_PHOTOS_PER_VENUE]: 20,
                        [LimitKeyEnum.MAX_VENUES]: 1
                    },
                    addonLimitsWithSeveralIncrements: [LimitKeyEnum.MAX_PHOTOS_PER_VENUE]
                })
            ]
        });
        expect(addons.map((addon) => addon.name)).toEqual([
            'Destacar un evento',
            'Más fotos',
            'Más locales'
        ]);
        expect(addons[1]?.gives).toMatch(/^Desde 20 fotos más/);
        expect(addons[2]?.gives).toMatch(/^1 más/);
    });

    it('offers nothing without a catalog', () => {
        expect(resolvePresentationAddons({ vertical: 'venue', plans: [] })).toEqual([]);
    });
});

describe.each([
    ['alojamientos', 'accommodation'],
    ['comer-y-salir', 'venue'],
    ['experiencias', 'experience']
] as const)('presentation page %s', (page, vertical) => {
    const source = readFileSync(
        resolve(__dirname, `../../../src/pages/[lang]/presentacion/${page}/index.astro`),
        'utf8'
    );
    const coming = source.slice(
        source.indexOf('<h3>Complementos que vienen</h3>'),
        source.indexOf('<h3>Hoy vienen con el plan</h3>')
    );

    it('takes plans and add-ons from the catalog', () => {
        expect(source).toContain(`fetchPublicPlans({ vertical: '${vertical}' })`);
        expect(source).toMatch(new RegExp(`<PresentationPlanTable [^>]*vertical="${vertical}"`));
        expect(source).toMatch(new RegExp(`<PresentationAddonTable vertical="${vertical}"`));
        expect(source).not.toContain('<th scope="col">Profesional</th>');
    });

    it('does not announce as coming what is on sale or already in a plan (P-221)', () => {
        expect(coming.length).toBeGreaterThan(100);
        expect(coming).not.toMatch(
            /Hoy, desde|Aparecer destacado|Estadísticas avanzadas|Destacar un evento|Certificado|identidad visual/
        );
    });

    it('does not list contact counts as missing: advanced statistics have them', () => {
        expect(source).not.toMatch(/Cuántos te contactaron|Las estadísticas son visitas/);
        expect(source).not.toContain('Valen para cualquiera de los tres planes');
    });

    it('says reviews can be answered and does not deny promotions (P-021, P-033)', () => {
        expect(source).toContain('Respondés cada reseña.');
        expect(source).not.toMatch(/Todavía no podés responder|No hay promociones/);
    });
});
