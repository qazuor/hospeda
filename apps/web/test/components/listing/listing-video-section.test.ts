import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync('src/components/listing/ListingVideoSection.astro', 'utf8');

describe('ListingVideoSection layout (P-175)', () => {
    it('lets a single video use the full width, capped to the screen height', () => {
        expect(source).not.toContain('max-inline-size: 48rem');
        expect(source).toContain('min(100%, calc(70vh * 16 / 9))');
    });

    it('styles the script-created iframe without the scoping attribute', () => {
        expect(source).toContain('.video-section :global(.video-section__iframe)');
    });
});
