/**
 * @file CompareModeToggle.compact.test.ts
 * @description Source guard for HOS-2987: in the compact (pinned) listing band the
 * compare toggle is a small ghost pill, visually secondary to the page title.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/compare/CompareModeToggle.module.css'),
    'utf8'
);
const rule = (selector: string): string =>
    css.match(new RegExp(`${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('CompareModeToggle in the compact band', () => {
    it('shrinks to 2rem, 0.8125rem text, regular weight, content-sized', () => {
        const toggle = rule(':global\\(\\.wave-header--compact\\) \\.toggle');
        expect(toggle).toContain('height: 2rem;');
        expect(toggle).toContain('font-size: 0.8125rem;');
        expect(toggle).toContain('font-weight: 500;');
        expect(toggle).toContain('inline-size: auto;');
    });

    it('is a ghost: transparent fill, neutral text and border', () => {
        const toggle = rule(':global\\(\\.wave-header--compact\\) \\.toggle');
        expect(toggle).toContain('background-color: transparent;');
        expect(toggle).toContain('color: var(--core-muted-foreground);');
        expect(toggle).toContain('border-color: var(--border);');
    });

    it('stays usable: hover tint and a brand-tinted active state remain', () => {
        expect(rule(':global\\(\\.wave-header--compact\\) \\.toggle:hover')).toContain(
            'background-color: var(--brand-primary-a08);'
        );
        expect(
            rule(':global\\(\\.wave-header--compact\\) \\.toggle\\[data-active="true"\\]')
        ).toContain('border-color: var(--brand-primary);');
    });

    it('lets the wrapper size to its content and drops the active hint', () => {
        expect(rule(':global\\(\\.wave-header--compact\\) \\.wrapper')).toContain(
            'inline-size: auto;'
        );
        expect(rule(':global\\(\\.wave-header--compact\\) \\.hint')).toContain('display: none;');
    });
});
