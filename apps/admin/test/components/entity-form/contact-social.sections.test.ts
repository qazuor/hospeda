import { expect, it } from 'vitest';
import { createContactConsolidatedSection as organizerContact } from '@/features/event-organizers/config/sections/contact.consolidated';
import { createSocialConsolidatedSection as organizerSocial } from '@/features/event-organizers/config/sections/social.consolidated';
import { createContactConsolidatedSection as sponsorContact } from '@/features/sponsors/config/sections/contact.consolidated';
import { createSocialConsolidatedSection as sponsorSocial } from '@/features/sponsors/config/sections/social.consolidated';

// Snapshots were captured before extracting the factories.
it.each([
    ['organizer contact', organizerContact],
    ['organizer social', organizerSocial],
    ['sponsor contact', sponsorContact],
    ['sponsor social', sponsorSocial]
] as const)('preserves every field in the %s configuration', (_name, createSection) => {
    expect(createSection()).toMatchSnapshot();
});
