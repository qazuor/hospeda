import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(__dirname, '../../../../src', rel), 'utf8');

describe('listing hub publish action (HOS-2919)', () => {
    it('renders a meter-action slot right after the completeness meter', () => {
        const hub = read('components/host/editor/ListingHub.astro');
        expect(hub.indexOf('part="meter"')).toBeGreaterThan(-1);
        expect(hub.indexOf('<slot name="meter-action" />')).toBeGreaterThan(
            hub.indexOf('part="meter"')
        );
    });

    it('fills the slot with the shared publish island on the venue/experience hub page', () => {
        const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/index.astro');
        expect(page).toContain('<Fragment slot="meter-action">');
        expect(page).toContain('<ListingHubPublish');
    });

    it('wires the same PublishButton and affordance gating as the owner card', () => {
        const island = read('components/host/editor/ListingHubPublish.client.tsx');
        expect(island).toContain("from '@/components/host/PublishButton.client'");
        expect(island).toContain('affordance={affordance}');
    });
});
