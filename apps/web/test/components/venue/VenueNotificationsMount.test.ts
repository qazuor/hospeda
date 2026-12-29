/**
 * @file VenueNotificationsMount.test.ts
 * @description Source contracts of the venue notification mounts (HOS-2266): the
 * «Seguir» and «Avisame» islands exist only behind the public
 * `notificationsEnabled === true` flag, hydrate lazily, and the page stays
 * session-blind. `.astro` cannot be rendered in Vitest, so the source is asserted.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../../src');
const read = (relative: string): string => readFileSync(resolve(SRC, relative), 'utf8');

describe('public venue page', () => {
    const page = read('pages/[lang]/comer-y-salir/[slug].astro');

    it('mounts «Seguir» lazily and only from the public flag', () => {
        expect(page).toMatch(
            /\{venue\.notificationsEnabled === true && \(\s*<div slot="actions" class="venue-detail__follow">\s*<PreviewInert>\s*<VenueFollowButton client:visible/
        );
    });

    it('hands the flag to the agenda, which gates «Avisame» on it', () => {
        expect(page).toContain('notificationsEnabled: venue.notificationsEnabled === true');
    });

    it('does not read the session to decide anything about notifications', () => {
        const follow = page.slice(page.indexOf('venue-detail__follow'));
        expect(follow.slice(0, 500)).not.toMatch(/Astro\.locals\.user|getSession/);
    });
});

describe('VenueEvents agenda', () => {
    const source = read('components/venue/VenueEvents.astro');

    it('mounts «Avisame» per event, lazily, only when the flag is true and the event is not suspended (HOS-2269)', () => {
        expect(source).toMatch(
            /notificationsEnabled === true && !suspended && \(\s*<VenueEventNotifyButton\s+client:visible/
        );
        expect(source).toContain('eventId={event.id}');
    });

    it('defaults the flag to false so an old caller shows no button', () => {
        expect(source).toContain('notificationsEnabled = false');
    });
});
