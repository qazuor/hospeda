/**
 * @file nosotros-index.test.ts
 * @description Source-read tests for the Nosotros page (HOS-2647). Astro pages cannot be rendered
 * in Vitest, so wiring is asserted against the source and the copy against the locale files.
 *
 * What they guard: the founding story and the separate vision block exist, the regional block
 * replaced the single-city one, the founder link is a plain safe external anchor, markup never
 * comes from i18n strings, and the closing section has exactly one CTA to the localized home.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(resolve(__dirname, '../../src/pages/[lang]/nosotros/index.astro'), 'utf8');

const LOCALES = ['es', 'en', 'pt'] as const;

const readAbout = (locale: string): Record<string, unknown> =>
    JSON.parse(
        readFileSync(
            resolve(__dirname, `../../../../packages/i18n/src/locales/${locale}/about.json`),
            'utf8'
        )
    );

const get = (tree: Record<string, unknown>, path: string): unknown =>
    path
        .split('.')
        .reduce<unknown>(
            (node, key) =>
                node && typeof node === 'object'
                    ? (node as Record<string, unknown>)[key]
                    : undefined,
            tree
        );

/** The section whose opening tag carries the given class, up to its closing tag. */
const section = (cls: string): string => {
    const start = src.indexOf(`<section class="${cls}`);
    expect(start, `section ${cls}`).toBeGreaterThan(-1);
    return src.slice(start, src.indexOf('</section>', start));
};

const STORY_KEYS = [
    'about.story.title',
    'about.story.paragraph1',
    'about.story.founder.name',
    'about.story.founder.rest',
    'about.story.paragraph3',
    'about.story.list.title',
    'about.story.list.item1',
    'about.story.list.item2',
    'about.story.list.item3',
    'about.story.list.today.title',
    'about.story.list.today.item1',
    'about.story.list.today.item2',
    'about.story.list.today.item3',
    'about.story.closing',
    'about.vision.tagline',
    'about.vision.title',
    'about.vision.text',
    'about.region.tagline',
    'about.region.title',
    'about.region.intro',
    'about.region.cta',
    'about.cta.button'
] as const;

const REGION_ITEMS = ['termas', 'riverBeaches', 'carnivals', 'nature', 'history'] as const;

describe('nosotros/index.astro, story and vision', () => {
    it('renders the story section with every story key', () => {
        const story = section('about-story');
        for (const key of STORY_KEYS.filter((k) => k.startsWith('about.story.'))) {
            // The "Hoy" items are rendered through a literal-key array, so check the page source.
            expect(src, key).toContain(`'${key}'`);
        }
        expect(story).toContain('about.story.founder.name');
        expect(story).toContain('about.story.closing');
    });

    it('nests the «Hoy» items inside the last item of the story list', () => {
        const story = section('about-story');
        expect(story).toContain('about-story__sublist');
        expect(story.indexOf('about.story.list.today.title')).toBeLessThan(
            story.indexOf('about-story__sublist')
        );
    });

    it('links the founder to https://qazuor.com as a plain anchor that opens normally', () => {
        expect(src).toContain("const FOUNDER_URL = 'https://qazuor.com';");
        const anchor = src.match(/<a class="about-story__link"[^>]*>/)?.[0] ?? '';
        expect(anchor).toContain('href={FOUNDER_URL}');
        expect(anchor).toContain('rel="noopener"');
        expect(anchor).not.toContain('target=');
    });

    it('never injects i18n strings as raw HTML', () => {
        expect(src).not.toContain('set:html');
        expect(src).not.toContain('innerHTML');
    });

    it('renders the vision as its own section, separate from the mission', () => {
        const vision = section('about-vision');
        expect(vision).toContain('about.vision.title');
        expect(vision).toContain('about.vision.text');
        expect(section('about-mission')).not.toContain('about.vision');
    });
});

describe('nosotros/index.astro, regional block and CTA', () => {
    it('renders the five regional items and a link to the localized destinations index', () => {
        const region = section('about-region');
        for (const item of REGION_ITEMS) {
            expect(src).toContain(`'about.region.items.${item}.label'`);
            expect(src).toContain(`'about.region.items.${item}.text'`);
        }
        expect(region).toContain("buildUrl({ locale, path: 'destinos' })");
        expect(region).toContain("t('about.region.cta')");
    });

    it('dropped the single-city region copy', () => {
        expect(src).not.toContain('about.region.teamOrigin');
        expect(src).not.toContain("t('about.region.text')");
    });

    it('closes with exactly one button, to the localized home', () => {
        const cta = section('about-cta');
        expect(cta.match(/<GradientButton/g)).toHaveLength(1);
        expect(cta).toContain("buildUrl({ locale, path: '' })");
        expect(cta).toContain("t('about.cta.button')");
    });
});

describe.each(LOCALES)('about.json (%s)', (locale) => {
    const about = readAbout(locale);

    it('defines every key the page renders, non-empty', () => {
        const keys = [
            ...STORY_KEYS,
            ...REGION_ITEMS.flatMap((item) => [
                `about.region.items.${item}.label`,
                `about.region.items.${item}.text`
            ])
        ];
        for (const key of keys) {
            const value = get({ about }, key);
            expect(typeof value, `${locale}:${key}`).toBe('string');
            expect((value as string).trim().length, `${locale}:${key}`).toBeGreaterThan(0);
        }
    });

    it('has no markup inside its strings', () => {
        expect(JSON.stringify(about)).not.toMatch(/<\/?[a-z][^>]*>/i);
    });

    it('states the founding year 2026 and no longer claims 2020', () => {
        expect(get({ about }, 'about.story.paragraph1')).toContain('2026');
        expect(JSON.stringify(about)).not.toContain('2020');
    });

    it('keeps Concepción del Uruguay in the story and out of the hero and mission', () => {
        expect(get({ about }, 'about.story.paragraph1')).toContain('Concepción del Uruguay');
        expect(get({ about }, 'about.hero.subtitle')).not.toMatch(/Concepci[oó]n/);
        expect(get({ about }, 'about.mission.text')).not.toMatch(/Concepci[oó]n/);
    });

    it('drops the replaced region and mission keys', () => {
        expect(get({ about }, 'about.region.teamOrigin')).toBeUndefined();
        expect(get({ about }, 'about.region.text')).toBeUndefined();
        expect(get({ about }, 'about.mission.vision')).toBeUndefined();
        expect(get({ about }, 'about.mission.mission')).toBeUndefined();
        expect(get({ about }, 'about.story.paragraph2')).toBeUndefined();
    });
});
