/**
 * HOS-962 — owner rich text becomes clean Markdown, never raw HTML.
 */
import { describe, expect, it } from 'vitest';
import { richTextToMarkdown } from '@/lib/markdown-export/rich-text-to-markdown';

const SITE = 'https://hospeda.com.ar';

function convert(raw: string, baseLevel?: number): string {
    return richTextToMarkdown({ locale: 'es', raw, siteOrigin: SITE, baseLevel });
}

describe('richTextToMarkdown', () => {
    it('converts TipTap HTML into Markdown', () => {
        const html =
            '<h2>Espacios</h2><p>Casa <strong>amplia</strong> y <em>luminosa</em>.<br>Con patio.</p>' +
            '<ul><li>Pileta</li><li>Parrilla<ul><li>Techada</li></ul></li></ul>' +
            '<ol><li>Uno</li><li>Dos</li></ol><blockquote><p>Cita</p></blockquote>' +
            '<p><a href="https://example.com/a">un enlace</a></p>';

        expect(convert(html)).toBe(
            [
                '### Espacios',
                'Casa **amplia** y *luminosa*.  \nCon patio.',
                '- Pileta\n- Parrilla\n   - Techada',
                '1. Uno\n2. Dos',
                '> Cita',
                '[un enlace](https://example.com/a)'
            ].join('\n\n')
        );
    });

    it('keeps Markdown input as equivalent Markdown, demoting headings under the section', () => {
        expect(convert('# Título\n\n## Sub\n\nTexto')).toBe('### Título\n\n#### Sub\n\nTexto');
    });

    it('never promotes a heading that already sits below the base level', () => {
        expect(convert('#### Profundo', 3)).toBe('#### Profundo');
    });

    it('strips scripts, event handlers and unsafe links', () => {
        const output = convert(
            '<p onclick="x()">Hola</p><script>alert(1)</script><a href="javascript:alert(1)">mal</a><img src="x" onerror="y()">'
        );

        expect(output).toContain('Hola');
        expect(output).not.toMatch(/alert|onclick|onerror|javascript:|<[a-z]/i);
    });

    it('escapes characters a Markdown reader would interpret', () => {
        expect(convert('<p>a*b_c [x] &lt;tag&gt;</p>')).toBe('a\\*b\\_c \\[x\\] \\<tag\\>');
    });

    it('treats plain text as one paragraph and empty input as empty', () => {
        expect(convert('Texto plano')).toBe('Texto plano');
        expect(convert('   ')).toBe('');
        expect(richTextToMarkdown({ locale: 'es', raw: null, siteOrigin: SITE })).toBe('');
    });
});
