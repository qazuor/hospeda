/**
 * @file publish-hub-plans-link.test.ts
 * @description HOS-2764: the sidebar «Publicar» now opens the publish hub
 * (`/mi-cuenta/publica/`) instead of the plans page. The plans stay one click
 * away as a SECONDARY option of that hub, never a wall in front of it.
 *
 * The page cannot be rendered here (SSR with a session), so the contract is
 * asserted on its source, as the repo's other page guards do.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(import.meta.dirname, '../../../src/pages/[lang]/mi-cuenta/publica/index.astro'),
    'utf8'
);

describe('publish hub offers the plans as a secondary option (HOS-2764)', () => {
    it('links the plans page with a secondary button', () => {
        expect(source).toMatch(/<LinkButton[^>]*variant="secondary"[^>]*href=\{plansHref\}/s);
        expect(source).toContain("buildUrl({ locale, path: 'planes' })");
    });

    it('labels the link through i18n', () => {
        expect(source).toContain("t('account.doors.publish.seePlans')");
    });

    it('renders the plans link after the publish options, not before them', () => {
        expect(source.indexOf('href={plansHref}')).toBeGreaterThan(
            source.indexOf('<DiscoveryDoorHub')
        );
    });
});
