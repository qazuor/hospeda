/**
 * @file account-hub-cards.test.ts
 * @description HOS-2756 visual review: the hubs «Mis viajes», «Mi perfil» and
 * «Mis negocios» put every group in the kit `Section` card, the surface the
 * other Mi cuenta pages use, with the shell's section rhythm between cards.
 *
 * `.astro` files cannot be rendered under Vitest in this repo, so these read
 * the SOURCE (see `test/layouts/account-tab-bar.test.ts`).
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../../src');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

const list = read('components/account/AccountHubList.astro');
const css = read('components/account/AccountHub.module.css');

describe('AccountHubList', () => {
    it('wraps its rows in a flush kit Section unless told it is already inside a card', () => {
        expect(list).toContain(
            "import { type HelpAnchor, Section } from '@/components/account/ui';"
        );
        expect(list).toContain('<Section title={title} helpId={helpId} flush>');
        expect(list).toContain('bare ? (');
        expect(list).toContain('readonly helpId: HelpAnchor;');
    });
});

describe('AccountHub.module.css', () => {
    it('separates the cards with the shell rhythm and splits rows by a divider', () => {
        expect(css).toMatch(/\.hub \{[^}]*gap: var\(--space-6\);/);
        expect(css).toContain('.list > li + li {');
        // A row inside a card is not a card of its own.
        expect(css).not.toMatch(/\.row \{[^}]*border-radius/);
    });
});

describe('hub pages', () => {
    it.each([
        ['pages/[lang]/mi-cuenta/viajes/index.astro', 'section:account.trips-hub'],
        ['pages/[lang]/mi-cuenta/perfil/index.astro', 'section:account.profile-hub'],
        ['pages/[lang]/mi-cuenta/negocios/index.astro', 'section:account.business-hub']
    ])('%s hands its groups a help anchor for the card', (file, anchor) => {
        expect(read(file)).toContain(anchor);
    });

    it('«Mis negocios» draws «Mis fichas» as a card and its areas as a sibling card', () => {
        const page = read('pages/[lang]/mi-cuenta/negocios/index.astro');
        const card = page.slice(page.indexOf('<Section title={t(section.titleKey)}'));
        const close = card.indexOf('</Section>');
        expect(close).toBeGreaterThan(0);
        // The empty rows sit inside the card without a card of their own...
        expect(card.slice(0, close)).toContain('sectionId="empty" helpId={helpId} bare');
        // ...and the areas follow it, never nested.
        expect(card.indexOf('sectionId="areas"')).toBeGreaterThan(close);
    });
});
