/**
 * @file accommodation-description-markdown.test.ts
 * @description HOS-817 — the public accommodation page must RENDER the
 * formatting the host editor lets an entitled owner save, and must never let
 * host-authored markup reach the DOM unsanitized.
 *
 * ## Why the bug existed
 *
 * `components/host/editor/BasicInfoSection.client.tsx` binds its
 * `<RichTextEditor>` to `data.description` — NOT to `richDescription`. So an
 * entitled host's bold/italic/lists are stored in `accommodation.description`,
 * while the public page routed that field through `renderPlain` (escape-only,
 * markdown NOT interpreted). Result: literal `**asterisks**` on a paid feature.
 *
 * ## Why rendering it leaks no entitlement
 *
 * `gateRichDescription` (apps/api/src/middlewares/accommodation-entitlements.ts, REMOVED by HOS-1416)
 * neutralized markdown in `description` at WRITE time via
 * `stripRichDescriptionSyntax` for any owner lacking CAN_USE_RICH_DESCRIPTION.
 * Markdown surviving in `description` therefore implies an entitled owner, so
 * the renderer needs no entitlement check of its own (and the page is pinned
 * below to keep having none).
 *
 * ## What this suite can and cannot prove
 *
 * Vitest cannot render `.astro` in this repo (no Astro vite plugin in the test
 * pipeline — the same limitation documented in
 * `test/components/account/PartnerMentionsSection.test.ts` and
 * `test/pages/detail-pages-html-sanitization.test.ts`). So the split is:
 *
 * - The XSS and markdown guarantees are asserted BEHAVIORALLY, by executing the
 *   real `renderContent` pipeline (`marked` -> `sanitizeHtml`) that the page
 *   feeds into `set:html`. These run actual code, not a source regex.
 * - The WIRING — that the page uses that pipeline for `description` and that the
 *   component never puts anything else into `set:html` — is asserted with
 *   static guards, because that is the only layer a source test can reach.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderContent } from '@/lib/render-content';

const SITE_ORIGIN = 'https://hospeda.test';

const PAGE_SRC = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/alojamientos/[slug].astro'),
    'utf8'
);

const COMPONENT_SRC = readFileSync(
    resolve(__dirname, '../../src/components/accommodation/Description.astro'),
    'utf8'
);

/**
 * Strips `/* *\/` and `//` comments so a wiring assertion reads the CODE, not
 * the prose about it — several of the comments in these two files quote the
 * very identifiers being asserted on (`renderPlain`, `set:html`).
 */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

const PAGE_CODE = stripComments(PAGE_SRC);
const COMPONENT_CODE = stripComments(COMPONENT_SRC);

// ============================================================================
// 1. THE BUG ITSELF — formatting must survive to HTML
// ============================================================================

describe('HOS-817 — the saved formatting reaches the public HTML', () => {
    /** The exact payload from the issue's reproduction. */
    const ISSUE_PAYLOAD =
        'Prueba: **esto va en negrita** y *esto en cursiva*\n\n- Primer punto de la lista\n- Segundo punto';

    it('renders **bold** as <strong>, not as literal asterisks', () => {
        const html = renderContent({ locale: 'es', raw: ISSUE_PAYLOAD, siteOrigin: SITE_ORIGIN });

        expect(html).toContain('<strong>esto va en negrita</strong>');
        expect(html).not.toContain('**esto va en negrita**');
    });

    it('renders *italic* as <em>', () => {
        const html = renderContent({ locale: 'es', raw: ISSUE_PAYLOAD, siteOrigin: SITE_ORIGIN });

        expect(html).toContain('<em>esto en cursiva</em>');
    });

    it('renders "- item" lines as a real <ul>/<li> list', () => {
        const html = renderContent({ locale: 'es', raw: ISSUE_PAYLOAD, siteOrigin: SITE_ORIGIN });

        expect(html).toContain('<ul>');
        expect(html).toContain('<li>Primer punto de la lista</li>');
        expect(html).not.toMatch(/^- Primer punto/m);
    });

    it('renders ## headings as <h2>', () => {
        const html = renderContent({
            locale: 'es',
            raw: '## Servicios\n\ntexto',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).toContain('<h2>Servicios</h2>');
    });

    it('leaves plain prose without markdown markers untouched in meaning', () => {
        const html = renderContent({
            locale: 'es',
            raw: 'Casa quinta con pileta y parrilla.',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).toContain('Casa quinta con pileta y parrilla.');
        expect(html).not.toContain('<strong>');
    });
});

// ============================================================================
// 2. XSS — THE MOST IMPORTANT TESTS IN THIS FILE
// ============================================================================

describe('HOS-817 security — host-authored payloads must not reach the DOM executable', () => {
    it('strips <script>alert(1)</script> entirely', () => {
        const html = renderContent({
            locale: 'es',
            raw: 'Hola <script>alert(1)</script> mundo',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('<script');
        expect(html).not.toContain('alert(1)');
        expect(html).toContain('Hola');
        expect(html).toContain('mundo');
    });

    it('strips an onerror handler from <img src=x onerror=...>', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<img src=x onerror="alert(document.cookie)">',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('onerror');
        expect(html).not.toContain('alert(document.cookie)');
    });

    it('strips on* handlers off any allowed tag', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<p onclick="alert(1)" onmouseover="alert(2)">texto</p>',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('onclick');
        expect(html).not.toContain('onmouseover');
        expect(html).toContain('texto');
    });

    it('removes a javascript: href from a markdown link', () => {
        const html = renderContent({
            locale: 'es',
            raw: '[click me](javascript:alert(1))',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('javascript:');
        expect(html).toContain('click me');
    });

    it('removes a javascript: href from a raw anchor', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<a href="javascript:alert(1)">click</a>',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('javascript:');
    });

    it('discards a non-YouTube <iframe> completely', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<iframe src="https://evil.example/pwn"></iframe>',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('<iframe');
        expect(html).not.toContain('evil.example');
    });

    it('strips <svg onload=...> and <object>/<embed> vectors', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<svg onload="alert(1)"></svg><object data="x"></object><embed src="x">',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('onload');
        expect(html).not.toContain('<object');
        expect(html).not.toContain('<embed');
    });

    it('neutralizes a data: URI scheme in an image', () => {
        const html = renderContent({
            locale: 'es',
            raw: '<img src="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">',
            siteOrigin: SITE_ORIGIN
        });

        expect(html).not.toContain('data:text/html');
    });
});

// ============================================================================
// 3. WIRING GUARDS — the layer a source test can actually reach
// ============================================================================

describe('HOS-817 wiring — the page feeds description through the sanitizing pipeline', () => {
    it('the page imports the markdown+sanitize pipeline', () => {
        expect(PAGE_CODE).toMatch(
            /import\s*\{\s*renderContent\s+as\s+renderRich\s*\}\s*from\s*['"]@\/lib\/render-content['"]/
        );
    });

    it('the page builds description HTML with renderRich, not renderPlain', () => {
        expect(PAGE_CODE).toMatch(
            /const\s+safeDescriptionHtml\s*=\s*accommodation\.description[\s\S]{0,120}?renderRich\(\{/
        );
    });

    it('the page no longer routes description through the escape-only helper', () => {
        // This is the regression that produced the literal asterisks.
        expect(PAGE_CODE).not.toContain('renderPlain');
        // Plain normalization is only for comparing duplicate text, never for the HTML body.
        expect(PAGE_CODE).toMatch(/descriptionText = stripMarkdownPlain\(/);
        expect(PAGE_CODE).toMatch(/safeRichDescriptionHtml : safeDescriptionHtml/);
    });

    it('the page passes the sanitized HTML into the component', () => {
        expect(PAGE_CODE).toContain('descriptionHtml={displayDescription}');
    });

    it('the page still gates rich HTML on richDescription presence only, with no entitlement logic', () => {
        // SPEC-187 FR-4: the API decides entitlement, the page never does.
        expect(PAGE_CODE).toMatch(/accommodation\.richDescription\s*\?/);
        // HOS-2554: EntitlementKeyEnum may only feed the catalog plan-name lookup.
        const withoutPlanNameLookup = PAGE_CODE.replace(/getGatePlanNames\(\{[^}]*\}\)/g, '');
        expect(PAGE_CODE).not.toMatch(/import\s*\{[^}]*\bEntitlementKey\b/);
        expect(PAGE_CODE).not.toContain('hasEntitlement(');
        expect(withoutPlanNameLookup).not.toMatch(/EntitlementKey(Enum)?\./);
    });
});

describe('HOS-817 wiring — Description.astro only ever set:html the sanitized prop', () => {
    it('declares descriptionHtml and no longer declares the plain-text prop', () => {
        expect(COMPONENT_CODE).toMatch(/readonly\s+descriptionHtml\s*:\s*string/);
        expect(COMPONENT_CODE).not.toMatch(/readonly\s+descriptionText\s*:/);
    });

    it('emits the description body via set:html bound to descriptionHtml', () => {
        expect(COMPONENT_CODE).toMatch(
            /set:html=\{shiftDescriptionHeadings\(\{ html: descriptionHtml \}\)\}/
        );
    });

    it('has exactly one set:html in the whole component', () => {
        // A second one is the shape a future edit would take to reintroduce the
        // XSS surface; make adding it a failing test rather than a review catch.
        const occurrences = COMPONENT_CODE.match(/set:html/g) ?? [];
        expect(occurrences).toHaveLength(1);
    });

    it('never pipes a raw or plain-text value into set:html', () => {
        expect(COMPONENT_CODE).not.toMatch(/set:html=\{\s*(?:descriptionText|summary|raw)/);
    });

    it('keeps summary as an auto-escaped text child, never as HTML', () => {
        // Deliberate scope decision (HOS-817): `summary` has NO write-time
        // entitlement gate, so interpreting markdown there would hand the paid
        // formatting feature to Basic-plan owners.
        // HOS-3081: the paragraph may carry a per-block `lang`; the summary stays a text child.
        expect(COMPONENT_CODE).toMatch(/<p(?: lang=\{blockLang\?\.summary\})?>\{summary\}<\/p>/);
    });

    it('does not import the escape-only helper any more', () => {
        expect(COMPONENT_CODE).not.toContain('renderPlain');
    });
});

describe('HOS-817 — the rendered HTML must never leak into meta / OG / JSON-LD', () => {
    /**
     * `description` is now HTML. Any surface that takes TEXT must keep taking a
     * text field, or a `<strong>` ends up inside a `<meta content="...">` or a
     * JSON-LD `description`. Verified at the time of the fix:
     *   - meta/OG  -> `seoDescription` = seo.description ?? summary ?? generated
     *     (`resolveSeoDescription`, HOS-3212)
     *   - JSON-LD  -> the same `seoDescription`
     * Neither reads `accommodation.description`, and `summary` is deliberately
     * left as plain text (see the component's note), so both stay plain.
     */
    it('builds seoDescription from seo.description with a summary fallback, not from description', () => {
        expect(PAGE_CODE).toMatch(
            /const\s+seoDescription\s*=\s*resolveSeoDescription\(\{[\s\S]{0,300}?summary:\s*accommodation\.summary/
        );
        const call = PAGE_CODE.slice(
            PAGE_CODE.indexOf('const seoDescription = resolveSeoDescription(')
        );
        expect(call.slice(0, call.indexOf('});'))).not.toMatch(/accommodation\.description/);
    });

    it('never feeds the sanitized HTML to the layout description or the JSON-LD', () => {
        expect(PAGE_CODE).not.toMatch(/description=\{safeDescriptionHtml\}/);
        expect(PAGE_CODE).not.toMatch(/description=\{accommodation\.description\}/);
        expect(PAGE_CODE).not.toMatch(/description=\{safeRichDescriptionHtml\}/);
    });

    it('feeds the JSON-LD description from the same plain-text seoDescription', () => {
        expect(PAGE_CODE).toMatch(
            /<LodgingBusinessJsonLd[\s\S]{0,200}?description=\{seoDescription\}/
        );
    });
});
