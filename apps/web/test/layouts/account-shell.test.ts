/**
 * @file account-shell.test.ts
 * @description Tests for the new account shell (HOS-2413 T-020). The template
 * mapping is pure and tested directly; the Astro files are asserted at source
 * level (Astro layouts cannot be rendered under Vitest) and the rendered
 * landmarks are proven by the structural e2e sweep.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ACCOUNT_SHELL_TEMPLATES,
    DEFAULT_ACCOUNT_SHELL_TEMPLATE,
    resolveShellTemplate
} from '../../src/components/account/ui';
import { ACCOUNT_NAV_STORAGE_KEY } from '../../src/lib/account-nav-collapse';

const read = (file: string) => readFileSync(resolve(__dirname, '../../src', file), 'utf8');
const shell = read('layouts/AccountShell.astro');
const shellCss = read('layouts/AccountShell.module.css');
const layout = read('layouts/AccountLayout.astro');

describe('resolveShellTemplate', () => {
    it.each(ACCOUNT_SHELL_TEMPLATES)('keeps the %s template', (template) => {
        expect(resolveShellTemplate({ template })).toBe(template);
    });

    it('falls back to the default for an unknown or missing template', () => {
        expect(resolveShellTemplate({ template: 'wide' })).toBe(DEFAULT_ACCOUNT_SHELL_TEMPLATE);
        expect(resolveShellTemplate({})).toBe(DEFAULT_ACCOUNT_SHELL_TEMPLATE);
    });

    it('declares exactly the five templates of the spec', () => {
        expect([...ACCOUNT_SHELL_TEMPLATES]).toEqual([
            'list',
            'form',
            'dashboard',
            'reading',
            'editor'
        ]);
    });
});

describe('AccountShell.astro', () => {
    it('passes the «Mis negocios» block into the sidebar slot and keeps the sidebar return link', () => {
        expect(shell).toContain('<AccountBusinessesBlock slot="businesses"');
        expect(shell).toContain('links={navModel.shell.zoneLinks}');
        expect(shell.indexOf('<AccountBusinessesBlock')).toBeGreaterThan(
            shell.indexOf('<AccountSidebar')
        );
        expect(shell).not.toContain('backLink: null');
        expect(shell).toContain('<AccountSidebar view={view}');
        // HOS-2756: the header carries one «Menú» island, no avatar sheet and no flags.
        const header = read('layouts/AccountHeader.astro');
        expect(header.match(/<MainMenu\b/g)).toHaveLength(1);
    });
    it('applies the remembered nav state before paint with a static inline script (HOS-2549)', () => {
        expect(shell).toContain('<script is:inline data-astro-rerun>');
        expect(shell).toContain(`localStorage.getItem('${ACCOUNT_NAV_STORAGE_KEY}')`);
    });

    it('uses the account chrome and composes the kit pieces', () => {
        expect(shell).toContain('slot="chrome-header"');
        expect(shell).toContain('<AccountBar client:media="(max-width: 63.99rem)"');
        expect(shell).toContain('<AccountSidebar');
        expect(shell).toContain('data-account-shell');
    });

    it('reads no session: the model arrives from the layout', () => {
        expect(shell).not.toContain('Astro.locals');
    });

    it('declares the content column as a named inline-size container', () => {
        expect(shellCss).toContain('container-type: inline-size;');
        expect(shellCss).toContain('container-name: account-content;');
    });

    it('shows the sidebar from 64rem and the bar below it', () => {
        expect(shellCss).toMatch(
            /@media \(min-width: 64rem\)[\s\S]*grid-template-columns: var\(--sidebar-w\)/
        );
        expect(shellCss).toMatch(/\.bar\s*{\s*display: none;/);
    });

    it('keeps the bar wrapper out of the box tree below 64rem so the sticky bar can travel (HOS-2563)', () => {
        // The wrapper is the base `.bar` rule, before any @media block.
        const base = shellCss.slice(0, shellCss.indexOf('@media'));
        expect(base).toMatch(/\.bar\s*{[^}]*display: contents;/);
        expect(base).not.toMatch(/\.bar\s*{[^}]*display: block;/);
    });

    it('lets every template fill the content column (HOS-2892)', () => {
        // The form and reading templates used to stop at 720px / 640px and left
        // half of a wide screen empty.
        expect(shellCss).not.toContain('var(--form-max)');
        expect(shellCss).not.toContain('var(--reading-max)');
        expect(shellCss).not.toMatch(/\[data-template="[^"]+"\][^{]*{[^}]*max-inline-size/);
    });

    it('never puts an auto inline margin on the content column itself (HOS-2601)', () => {
        // From 64rem .content is a grid item with inline-size containment: an
        // auto inline margin makes it fit-content, and contained content counts
        // as zero wide, so the column collapses to its padding (measured: 48px).
        const contentRules = shellCss.match(/\.content(?:\[[^\]]*\])?\s*{[^}]*}/g) ?? [];
        expect(contentRules.length).toBeGreaterThan(0);
        for (const rule of contentRules) {
            expect(rule).not.toMatch(/margin-inline(?:-start|-end)?:[^;]*auto/);
        }
    });
});

describe('AccountLayout frame (OD-1, legacy retired by HOS-2508)', () => {
    it('always renders AccountShell and has no legacy frame left', () => {
        expect(layout).toContain('<AccountShell');
        expect(layout).not.toMatch(/\bshell\b\s*[=?:]/);
        expect(layout).not.toContain("'legacy'");
        expect(layout).not.toContain('<BaseLayout');
        expect(layout).not.toContain('account-page__');
    });
});
