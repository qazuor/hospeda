// turbo-inputs: package-internal (every derived root below stays inside this package)
/**
 * @file ListingEditor.cards.test.ts
 * @description Structural guard (HOS-371) for the per-section cards.
 *
 * Asserted on the SOURCE, not on rendered output, for two reasons: CSS Modules
 * `composes` is resolved at build time (jsdom sees only the local class name,
 * so a rendered-DOM assertion could not tell a composed card from a bare div),
 * and the page is an `.astro` file, which Vitest cannot render — the project's
 * documented convention for both cases (see `apps/web/CLAUDE.md` → Testing).
 *
 * @module test/components/listing/ListingEditor.cards
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LISTING_DIR = resolve(__dirname, '../../../src/components/listing');
const EDITOR_DIR = resolve(LISTING_DIR, 'editor');

const read = (path: string) => readFileSync(path, 'utf8');

const fieldsCss = read(resolve(EDITOR_DIR, 'editor-fields.module.css'));
const editorCss = read(resolve(LISTING_DIR, 'ListingEditor.module.css'));
const translationPanel = read(
    resolve(LISTING_DIR, '../account/editor/ListingTranslationsSection.client.tsx')
);
const sharedTranslationEditor = read(
    resolve(LISTING_DIR, '../account/editor/TranslationEditor.tsx')
);
/**
 * Every route of the listing editor (HOS-1080).
 *
 * Was a single `editar.astro`. The card rules below are properties of the pages
 * as a set, so the sweep has to be over all of them — reading only one would
 * leave ten unguarded.
 */
const ROUTES_DIR = resolve(
    __dirname,
    '../../../src/pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar'
);
const EDITOR_ROUTES = readdirSync(ROUTES_DIR).filter((name) => name.endsWith('.astro'));

/**
 * Every client component under `editor/` — not just `*Section.client.tsx`.
 *
 * Discovering by suffix would leave anything the sections compose (today
 * `ListingPhoneField.tsx`, tomorrow any `*Field`/`*Block`) unscanned, and a
 * `<section>` added there would be just as uncarded.
 */
const EDITOR_COMPONENTS = readdirSync(EDITOR_DIR).filter((name) => name.endsWith('.tsx'));

/** The subset that renders a top-level form section, i.e. must own a card. */
const SECTION_FILES = EDITOR_COMPONENTS.filter((name) => name.endsWith('Section.client.tsx'));

/** Strips comments so this file's own prose about `<fieldset>` is not scanned. */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

/**
 * Concatenates EVERY `.section { ... }` rule in a CSS module, not just the
 * first.
 *
 * A second `.section` block appended later in the same file would otherwise
 * slip a `padding: 0` past the assertions below — and by source order that
 * later block WINS, which is exactly the "cancels the card, no-op on screen,
 * tests still green" failure this guard exists to catch.
 */
function sectionRule(css: string): string {
    return [...css.matchAll(/\.section\s*\{[^}]*\}/g)].map((match) => match[0]).join('\n');
}

describe('ListingEditor — per-section cards (HOS-371)', () => {
    it('composes the canonical AccountSection card recipe rather than redefining one', () => {
        expect(sectionRule(fieldsCss)).toMatch(
            /composes:\s*card from ["']\.\.\/\.\.\/account\/AccountSection\.module\.css["']/
        );
    });

    it('does not reset padding/border on .section, which would silently cancel the card', () => {
        // `composes` only adds a class name; conflicts resolve by source order,
        // and this file is emitted after the composed one. A `padding: 0` or
        // `border: none` here would win and the "card" would render exactly like
        // the pre-HOS-371 stacked divs — visually a no-op, with green tests.
        const rule = sectionRule(fieldsCss);
        expect(rule).not.toMatch(/padding:\s*0/);
        expect(rule).not.toMatch(/border:\s*none/);
    });

    it('pulls the fieldset legend back into normal flow so it cannot escape the card', () => {
        // A UA paints a <legend> ON the fieldset's top border, outside the
        // padding box — invisible on a borderless fieldset, but against a real
        // card it slices the brand accent bar in half.
        expect(fieldsCss).toMatch(/\.section\s*>\s*legend\s*\{[^}]*float:\s*left/);
        expect(fieldsCss).toMatch(/\.section\s*>\s*legend\s*\+\s*\*\s*\{[^}]*clear:\s*both/);
    });

    it('lets the form fill its column instead of capping it narrower than its own cards', () => {
        // A 720px cap would inset every card from the page header above it, on
        // the same page, at two visibly different widths.
        const editorRule = editorCss.match(/\.editor\s*\{[^}]*\}/)?.[0] ?? '';
        expect(editorRule).not.toMatch(/max-width/);
    });

    it('gives every <section> element under editor/ a card', () => {
        // A top-level `<section>` without the card class is the one block that
        // would be missing its card. `<fieldset>` is deliberately NOT asserted
        // the same way: two of them (the amenity catalog groups, the phone pair)
        // are legitimately nested non-cards, and an allowlist of "the fieldsets
        // that may skip the card" is precisely the escape hatch a fail-open
        // hides in. The next assertion covers the fieldset-rooted sections.
        let carded = 0;

        for (const file of EDITOR_COMPONENTS) {
            const code = stripComments(read(resolve(EDITOR_DIR, file)));

            for (const tag of code.match(/<section\b[^>]*>/g) ?? []) {
                expect(tag, `${file}: <section> without the card class`).toMatch(
                    /(styles|fieldStyles)\.section/
                );
                carded += 1;
            }
            // The kit `Section` (HOS-2415) IS the card: it owns its own box, and
            // `EditorSection` renders it without the title the page already shows.
            carded += (code.match(/<(?:Editor)?Section\b/g) ?? []).length;
        }

        // Non-vacuity: the guard must actually have inspected the real form.
        expect(EDITOR_COMPONENTS.length).toBeGreaterThanOrEqual(8);
        // Contact moved to `account/editor-fields` (HOS-2497), so fewer cards
        // live here than before; the floor still proves the sweep saw the form.
        expect(carded).toBeGreaterThanOrEqual(8);
    });

    it('makes every section component own at least one card', () => {
        // Catches a whole section shipping uncarded — including the two whose
        // card is a <fieldset> (contact, social networks), which the <section>
        // sweep above cannot see.
        //
        // Deliberately NOT phrased as "the ROOT element is a card": a regex over
        // source cannot identify the returned root (a component may open with a
        // wrapper <div>, or return a Fragment of siblings as BasicInfoSection
        // does), and an assertion whose message claims more than its predicate
        // checks is worse than none — a reviewer trusts the message.
        for (const file of SECTION_FILES) {
            const code = stripComments(read(resolve(EDITOR_DIR, file)));

            // The concurrent photo extraction owns its kit Section in the shared editor.
            if (code.includes('<PhotoEditor')) {
                expect(read(resolve(LISTING_DIR, '../account/editor/PhotoEditor.tsx'))).toContain(
                    '<Section'
                );
                continue;
            }

            // A kit `<Section>` (HOS-2415), or its `<EditorSection>` wrapper, counts: it renders the card itself.
            expect(code, `${file}: renders no card at all`).toMatch(
                /<(section|fieldset)\b[^>]*(styles|fieldStyles)\.section|<(?:Editor)?Section\b/
            );
        }

        // HOS-2495 deleted `MediaSection` (7 -> 6): venue and experience photos
        // are the shared `PhotoSection`, which lives outside `editor/` and is
        // guarded by the next test.
        expect(SECTION_FILES.length).toBeGreaterThanOrEqual(6);
        expect(SECTION_FILES).not.toContain('MediaSection.client.tsx');
    });

    it('makes the shared photo section of every vertical own its card (HOS-2495)', () => {
        // The comercio fotos route mounts `host/editor/PhotoSection`, outside the
        // `editor/` sweep above; its card is the kit `<Section>` of `PhotoEditor`.
        const photoSection = stripComments(
            read(resolve(LISTING_DIR, '../host/editor/PhotoSection.client.tsx'))
        );
        const photoEditor = stripComments(
            read(resolve(LISTING_DIR, '../account/editor/PhotoEditor.tsx'))
        );
        const comercioFotosRoute = read(resolve(ROUTES_DIR, 'fotos.astro'));

        expect(comercioFotosRoute).toContain('<PhotoSection');
        expect(photoSection).toContain('<PhotoEditor');
        expect(photoEditor).toMatch(/<Section\b/);
    });

    it('keeps the orchestrator free of raw sections that would bypass the sweep', () => {
        // The orchestrator composes section COMPONENTS; it renders no
        // <section>/<fieldset> of its own. Stating that here is what keeps the
        // per-file sweep above a complete picture of the form — otherwise a
        // block added straight into the <form> is guarded by nothing.
        const code = stripComments(read(resolve(LISTING_DIR, 'ListingEditor.client.tsx')));

        expect(code.match(/<(section|fieldset)\b/g) ?? []).toHaveLength(0);
    });

    it('makes the translation panel its own card instead of a bare fieldset', () => {
        expect(translationPanel).toContain('<TranslationEditor');
        expect(sharedTranslationEditor).toContain('<Section');
        expect(sharedTranslationEditor).toContain("slug: 'traducciones'");
    });

    it('drops the translation panel resets and margin that would cancel or hollow the card', () => {
        expect(translationPanel).not.toContain('<fieldset');
        expect(translationPanel).not.toContain('ListingTranslationPanel.module.css');
        expect(translationPanel).not.toMatch(/<Section\b/);
        expect(sharedTranslationEditor).not.toMatch(/<Section[^>]*className=/);
    });

    it('no route wraps a section in an outer AccountSectionCard', () => {
        // The sections render their own cards; an outer one would nest them —
        // double border, double padding, two stacked brand accent bars. That was
        // HOS-371 for the form and HOS-827 for the FAQ manager, which a
        // page-level card made 202px wider and 227px further left than every
        // other card on the page.
        //
        // The hub is not an exception: it renders `EditorHub`, which composes
        // `AccountSectionCard` INSIDE itself, one per nav group.
        for (const file of EDITOR_ROUTES) {
            expect(read(resolve(ROUTES_DIR, file)), file).not.toContain('<AccountSectionCard');
        }

        // Non-vacuity: the sweep must have seen the real route set.
        expect(EDITOR_ROUTES.length).toBeGreaterThanOrEqual(11);
    });
});
