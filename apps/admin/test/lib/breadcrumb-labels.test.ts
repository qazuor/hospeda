/**
 * Tests for the breadcrumb label sources and their subscription i18n keys
 * (HOS-1754, HOS-4241).
 *
 * Covers:
 * - TEST:1754:3 — the route patterns and segment maps for the subscription pages.
 * - TEST:1754:4 — the three new keys exist and are translated in es/en/pt.
 * - HOS-4241 — the menu label index names the routes the menu declares; the
 *   full-path map is gone, so a menu rename changes breadcrumbs by itself.
 *
 * The i18n JSON files are read from disk so the test fails if a locale is
 * missing a key, even though the runtime translation falls back to English.
 *
 * @see apps/admin/src/lib/breadcrumb-labels.ts
 * @see apps/admin/src/lib/nav/menu-label-index.ts
 * @see packages/i18n/src/locales/{es,en,pt}/admin-menu.json
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import { breadcrumbRoutePatternLabels, breadcrumbSegmentLabels } from '@/lib/breadcrumb-labels';
import { menuLabelIndex } from '@/lib/nav/menu-label-index';

type Locale = 'es' | 'en' | 'pt';

const LOCALES: readonly Locale[] = ['es', 'en', 'pt'];

const readBilling = (locale: Locale): Record<string, unknown> => {
    const file = resolve(
        __dirname,
        `../../../../packages/i18n/src/locales/${locale}/admin-menu.json`
    );
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        billing?: Record<string, unknown>;
    };
    return parsed.billing ?? {};
};

const NEW_KEYS = ['subscription', 'subscriptionCancellation', 'subscriptionRevocation'] as const;

const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

describe('subscription breadcrumb label maps', () => {
    it('names permanent grants from the menu, not from a path map (HOS-4241)', () => {
        expect(MENU_LABELS.get('/clientes/accesos-permanentes')).toBe('Accesos permanentes');
        for (const locale of LOCALES) {
            expect(readBilling(locale).permanentGrants).toEqual(expect.any(String));
        }
    });
    it('names /clientes/suscripciones from the menu index', () => {
        expect(MENU_LABELS.get('/clientes/suscripciones')).toBe('Suscripciones');
    });

    it('maps the subscription id route pattern to the short subscription label', () => {
        expect(breadcrumbRoutePatternLabels['/clientes/suscripciones/$subscriptionId']).toBe(
            'admin-menu.billing.subscription'
        );
    });

    it('maps the cancellation and revocation leaf segments', () => {
        expect(breadcrumbSegmentLabels.cancellation).toBe(
            'admin-menu.billing.subscriptionCancellation'
        );
        expect(breadcrumbSegmentLabels.revocation).toBe(
            'admin-menu.billing.subscriptionRevocation'
        );
    });
});

describe('subscription breadcrumb i18n keys', () => {
    it('defines the three new keys as non-empty strings in every locale', () => {
        for (const locale of LOCALES) {
            const billing = readBilling(locale);
            for (const key of NEW_KEYS) {
                expect(typeof billing[key], `${locale}.${key}`).toBe('string');
                expect((billing[key] as string).trim().length, `${locale}.${key}`).toBeGreaterThan(
                    0
                );
            }
        }
    });

    it('uses the expected Spanish copy', () => {
        const es = readBilling('es');
        expect(es.subscription).toBe('Suscripción');
        expect(es.subscriptionCancellation).toBe('Baja');
        expect(es.subscriptionRevocation).toBe('Revocación');
    });

    it('does not copy the Spanish copy into en or pt', () => {
        const es = readBilling('es');
        for (const locale of ['en', 'pt'] as const) {
            const billing = readBilling(locale);
            for (const key of NEW_KEYS) {
                expect(billing[key], `${locale}.${key}`).not.toBe(es[key]);
            }
        }
    });
});

describe('HOS-2081 CA-3 subscription action segment labels', () => {
    it('maps pause, plan-change and courtesy to their billing keys', () => {
        expect(breadcrumbSegmentLabels.pause).toBe('admin-menu.billing.subscriptionPause');
        expect(breadcrumbSegmentLabels['plan-change']).toBe(
            'admin-menu.billing.subscriptionPlanChange'
        );
        expect(breadcrumbSegmentLabels.courtesy).toBe('admin-menu.billing.subscriptionCourtesy');
    });

    it('defines the three new label keys in every locale', () => {
        const keys = ['subscriptionPause', 'subscriptionPlanChange', 'subscriptionCourtesy'];
        for (const locale of LOCALES) {
            const billing = readBilling(locale);
            for (const key of keys) {
                expect(typeof billing[key], `${locale}.${key}`).toBe('string');
                expect((billing[key] as string).trim().length, `${locale}.${key}`).toBeGreaterThan(
                    0
                );
            }
        }
    });
});

describe('integrations breadcrumb label (HOS-3029)', () => {
    it('names /plataforma/integraciones from the menu index', () => {
        expect(MENU_LABELS.get('/plataforma/integraciones')).toBe('Integraciones');
        for (const locale of LOCALES) {
            const file = resolve(
                __dirname,
                `../../../../packages/i18n/src/locales/${locale}/admin-menu.json`
            );
            const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
                platform?: Record<string, unknown>;
            };
            const value = parsed.platform?.integrations;
            expect(typeof value, locale).toBe('string');
            expect((value as string).trim().length, locale).toBeGreaterThan(0);
        }
    });
});
