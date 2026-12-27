/**
 * HOS-55 (AC-14.1, AC-14.3, AC-14.8): the host pricing page grouped in accommodations, complexes
 * and hotels. The sections are really rendered (`render-astro.ts`), so what is asserted is the
 * HTML a reader without JavaScript gets, and the tabs run over that same HTML.
 */

import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PublicPlanData } from '../../../src/lib/billing/fetch-plans';
import { initPlanFamilyTabs } from '../../../src/lib/billing/plan-family-tabs';
import { createTranslations, type SupportedLocale } from '../../../src/lib/i18n';
import { type AstroRenderer, createAstroRenderer } from '../../helpers/render-astro';

const UNLIMITED = 2_147_483_647;
const TIERS = ['basico', 'pro', 'premium'] as const;
const LOCALES: readonly SupportedLocale[] = ['es', 'en', 'pt'];
const COMMON_ENTITLEMENTS = [
    ['publish_accommodations', 'view_basic_stats'],
    ['publish_accommodations', 'view_basic_stats', 'can_sync_external_calendar'],
    [
        'publish_accommodations',
        'view_basic_stats',
        'can_sync_external_calendar',
        'view_advanced_stats'
    ]
] as const;

/** Unit caps and prices are this test's own on purpose: none of them is a real one. */
const FAMILIES = [
    { family: 'SINGLE', prefix: 'owner', name: '', price: 11_100, caps: () => ({}) },
    {
        family: 'COMPLEX',
        prefix: 'complejo',
        name: 'Complejo ',
        price: 22_200,
        caps: (tier: number) => ({
            max_complex_units: [3, 9, UNLIMITED][tier] as number,
            max_photos_per_unit: [4, 7, 12][tier] as number
        })
    },
    {
        family: 'HOTEL',
        prefix: 'hotel',
        name: 'Hotel ',
        price: 33_300,
        caps: (tier: number) => ({
            max_complex_units: [3, 9, UNLIMITED][tier] as number,
            max_hotel_rooms: [6, 14, UNLIMITED][tier] as number,
            max_photos_per_unit: [4, 7, 12][tier] as number
        })
    }
] as const;

const PLANS: readonly PublicPlanData[] = FAMILIES.flatMap((group, groupIndex) =>
    TIERS.map((tier, index) => {
        const monthlyPriceArs = (group.price + index * 1_000) * 100;
        const id = `${group.prefix}-${tier}`;
        return {
            id,
            planVersionId: `${id}-v1`,
            vertical: 'accommodation',
            slug: id,
            name: `${group.name}${tier}`,
            description: id,
            category: 'owner',
            family: group.family,
            monthlyPriceArs,
            annualPriceArs: monthlyPriceArs * 10,
            hasTrial: true,
            trialDays: 30,
            sortOrder: groupIndex * 3 + index,
            isActive: true,
            inheritsTouristVip: false,
            entitlements: [
                ...(COMMON_ENTITLEMENTS[index] ?? []),
                ...(group.family !== 'SINGLE' && index > 0 ? ['view_unit_stats'] : [])
            ],
            limits: { max_accommodations: index + 1, ...group.caps(index) },
            billingOptions: { monthly: `${id}-m`, annual: `${id}-a` }
        };
    })
);
const COMMON_PLANS = PLANS.filter((plan) => plan.family === 'SINGLE');

let renderer: AstroRenderer;
beforeAll(async () => {
    renderer = await createAstroRenderer();
}, 120_000);
afterAll(async () => {
    await renderer?.close();
});

/** Render the sections every pricing page shares and parse them, without running any script. */
async function renderPage({
    plans,
    locale = 'es',
    audience = 'owner'
}: {
    readonly plans: readonly PublicPlanData[];
    readonly locale?: SupportedLocale;
    readonly audience?: 'owner' | 'venue';
}): Promise<{ readonly html: string; readonly document: Document }> {
    const rendered = await renderer.render({
        component: '/src/components/billing/AudiencePricingSections.astro',
        props: {
            locale,
            audience,
            plans,
            touristVipBenefits: null,
            intlLocale: locale === 'en' ? 'en-US' : 'es-AR',
            copyRoot: `pricing.${audience}`,
            faqs: [],
            hasComparison: true
        }
    });
    // Astro numbers the islands of the whole process: not part of what the page says.
    const html = rendered.replace(/ prefix="r\d+"/g, '');
    return { html, document: new JSDOM(html).window.document };
}

const text = (node: Element | null | undefined): string =>
    (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const texts = (root: ParentNode, selector: string): string[] =>
    [...root.querySelectorAll(selector)].map((node) => text(node));
const cardPanel = (document: Document, key: string): HTMLElement => {
    const panel = document.getElementById(`plan-family-cards-${key}`);
    if (panel === null) throw new Error(`no panel for ${key}`);
    return panel;
};

describe('nine plans, without JavaScript', () => {
    it('stacks the three groups, each with its name, its line and its three cards', async () => {
        const { document } = await renderPage({ plans: PLANS });

        const panels = [...document.querySelectorAll('.pricing-cards__family')];

        expect(panels.map((panel) => text(panel.querySelector('h3')))).toEqual([
            'Alojamientos',
            'Complejos',
            'Hoteles y hostels'
        ]);
        for (const panel of panels) {
            expect(panel.hasAttribute('hidden')).toBe(false);
            expect(text(panel.querySelector('.plan-family-heading__desc'))).not.toBe('');
            expect(panel.querySelectorAll('[data-pricing-card]')).toHaveLength(3);
            expect(texts(panel, 'h4')).toEqual(['Básico', 'Profesional', 'Premium']);
        }
        // Dead controls stay out of sight until the script brings them to life.
        expect(document.querySelector('[data-plan-family-tabs]')?.hasAttribute('hidden')).toBe(
            true
        );
    });

    it('compares each plan with the one before it in its own group', async () => {
        const { document } = await renderPage({ plans: PLANS });

        for (const key of ['single', 'complex', 'hotel']) {
            expect(texts(cardPanel(document, key), '.pricing-card__delta-heading')).toEqual([
                'Este plan incluye:',
                'Todo lo del plan Básico, más:',
                'Todo lo del plan Profesional, más:'
            ]);
        }
        const [basic, pro] = cardPanel(document, 'complex').querySelectorAll('[data-pricing-card]');
        expect(texts(basic as Element, '.pricing-card__limit-value')).toContain(
            'Alojamientos publicados: 1'
        );
        expect(texts(basic as Element, '.pricing-card__limit-value')[0]).toBe(
            'Unidades publicadas en complejos: 3'
        );
        expect(text(pro)).toContain('Estadísticas por unidad');
    });

    it('shows one payment toggle, and never repeats an id or a radio group', async () => {
        const { document } = await renderPage({ plans: PLANS });

        const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
        const names = ['single', 'complex', 'hotel'].map((key) => [
            ...new Set(
                [
                    ...cardPanel(document, key).querySelectorAll<HTMLInputElement>(
                        '[data-pricing-select]'
                    )
                ].map((input) => input.name)
            )
        ]);

        expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
        expect(names.map((own) => own.length)).toEqual([1, 1, 1]);
        expect(new Set(names.flat()).size).toBe(3);
        expect(document.querySelectorAll('.pricing-toggle')).toHaveLength(1);
        for (const node of document.querySelectorAll('[aria-labelledby]')) {
            expect(ids).toContain(node.getAttribute('aria-labelledby'));
        }
    });

    it.each(LOCALES)('says everything in %s, with no raw key and no em dash', async (locale) => {
        const { document } = await renderPage({ plans: PLANS, locale });
        const { t } = createTranslations(locale);

        const groups = [...document.querySelectorAll('.pricing-cards__family')];
        const copy = groups.map((node) => text(node)).join(' ');

        expect(texts(document, '[data-plan-family-tabs] [role="tab"]')).toEqual(
            ['single', 'complex', 'hotel'].map((key) => t(`pricing.families.${key}.title`))
        );
        expect(copy).not.toMatch(/(pricing|billing)\.[a-z]/i);
        expect(copy).not.toContain('\u2014');
        for (const plan of PLANS) {
            expect(copy).toContain(t(`billing.plan.${plan.slug}.description`));
            expect(copy).toContain(t(`pricing.recommendedFor.plan.${plan.slug}`));
        }
    });
});

describe('amounts come from the catalog (AC-14.3)', () => {
    it('changes the card, and only that card, when the catalog price changes', async () => {
        const repriced = PLANS.map((plan) =>
            plan.slug === 'complejo-pro' ? { ...plan, monthlyPriceArs: 9_876_500 } : plan
        );

        const before = await renderPage({ plans: PLANS });
        const after = await renderPage({ plans: repriced });
        const amounts = (document: Document) =>
            texts(document, '.pricing-card__amount--monthly').map((amount) =>
                amount.replace(/\D/g, '')
            );

        const expected = PLANS.map((plan) => String(plan.monthlyPriceArs / 100));
        expect(amounts(before.document)).toEqual(expected);
        expect(amounts(after.document)).toEqual(expected.with(4, '98765'));
    });
});

describe('while the unit plans are hidden', () => {
    it('renders one plain grid, the same with common plans as with an API without families', async () => {
        const common = await renderPage({ plans: COMMON_PLANS });
        const older = await renderPage({
            plans: COMMON_PLANS.map(({ family: _family, ...plan }) => plan)
        });

        expect(common.html).toBe(older.html);
        expect(common.html).not.toContain('plan-family');
        expect(common.html).not.toContain('pricing-cards__family');
        expect(common.document.querySelectorAll('#pricing-cards-grid h3')).toHaveLength(3);
        expect(common.document.querySelector<HTMLInputElement>('[data-pricing-select]')?.name).toBe(
            'pricing-select-owner'
        );
    });

    it('leaves another audience on its plain grid', async () => {
        const { html, document } = await renderPage({
            audience: 'venue',
            plans: COMMON_PLANS.map(({ family: _family, ...plan }) => ({
                ...plan,
                vertical: 'venue'
            }))
        });

        expect(html).not.toContain('plan-family');
        expect(document.querySelectorAll('#pricing-cards-grid [data-pricing-card]')).toHaveLength(
            3
        );
    });
});

describe('the tabs, over the rendered page', () => {
    async function mount() {
        const { document } = await renderPage({ plans: PLANS });
        initPlanFamilyTabs({ root: document });
        const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
        const press = (key: string): void => {
            const view = document.defaultView as unknown as { KeyboardEvent: typeof KeyboardEvent };
            document.activeElement?.dispatchEvent(
                new view.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
            );
        };
        const visible = (): (string | undefined)[] =>
            [...document.querySelectorAll<HTMLElement>('.pricing-cards__family')]
                .filter((panel) => !panel.hidden)
                .map((panel) => panel.dataset.planFamilyPanel);
        return { document, tabs, press, visible };
    }

    it('shows the first group only, with every tab linked to its panels', async () => {
        const { document, tabs, visible } = await mount();

        expect(document.querySelector<HTMLElement>('[role="tablist"]')?.hidden).toBe(false);
        expect(visible()).toEqual(['single']);
        expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
            'true',
            'false',
            'false'
        ]);
        expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
        for (const tab of tabs) {
            const controls = (tab.getAttribute('aria-controls') ?? '').split(' ');
            expect(controls[0]).toBe(`plan-family-cards-${tab.dataset.planFamily}`);
            for (const id of controls) {
                const panel = document.getElementById(id);
                expect(panel?.getAttribute('role')).toBe('tabpanel');
                expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
            }
        }
    });

    it('moves with a click and with the arrows, Home and End', async () => {
        const { document, tabs, press, visible } = await mount();

        tabs[1]?.click();
        expect(visible()).toEqual(['complex']);

        tabs[1]?.focus();
        const walk = ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].map((key) => {
            press(key);
            return [visible()[0], (document.activeElement as HTMLElement).dataset.planFamily];
        });

        expect(walk).toEqual([
            ['hotel', 'hotel'],
            ['single', 'single'],
            ['hotel', 'hotel'],
            ['single', 'single'],
            ['hotel', 'hotel']
        ]);
    });
});

describe('the extra listing and photo packs (AC-14.8)', () => {
    const NOTE = {
        es: { units: 'No suma unidades', photos: 'No suma fotos por unidad' },
        en: { units: 'does not add units', photos: 'does not add photos per unit' },
        pt: { units: 'Não adiciona unidades', photos: 'Não adiciona fotos por unidade' }
    } as const;

    it.each(LOCALES)('say in %s that they add no units and no photos per unit', (locale) => {
        const { t } = createTranslations(locale);
        const description = (slug: string) => t(`billing.addon.${slug}.description`);

        for (const slug of ['extra-accommodations-1', 'extra-accommodations-5']) {
            expect(description(slug)).toContain(NOTE[locale].units);
        }
        for (const slug of ['extra-photos-20', 'extra-photos-50']) {
            expect(description(slug)).toContain(NOTE[locale].photos);
        }
    });
});
