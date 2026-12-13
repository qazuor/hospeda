/**
 * @file full-width-account-screens.test.ts
 * @description HOS-2892: the listing editor (hub and section pages) used to stop
 * at `--form-max` (720px) and left the right half of a wide screen empty. Every
 * screen of the panel now fills its content column; the only narrow frame left
 * is FocusShell (password and complete-profile flows), which is centered and
 * has no sidebar.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

describe('full-width account screens', () => {
    it.each([
        'layouts/EditorShellLayout.astro',
        'components/host/editor/EditorHub.astro',
        'components/host/editor/ListingHub.module.css',
        'layouts/AccountShell.module.css'
    ])('%s does not cap its width with a layout token', (path) => {
        const source = read(path);
        expect(source).not.toMatch(/max-inline-size:\s*var\(--(form|reading)-max\)/u);
    });
});
