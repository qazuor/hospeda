/**
 * @file publish-copy-keys.ts
 * @description The i18n key of each vertical's publish confirmation copy, shared
 * by every surface that mounts `PublishButton` for a venue or experience (the
 * owner card actions and the listing hub, HOS-2919).
 */

import type { PublishVerticalSlug } from '@/lib/api/endpoints-protected';

/** Confirmation headline of a first publish, per vertical. */
export const PUBLISH_CONFIRM_TITLE_KEY: Readonly<Record<PublishVerticalSlug, string>> = {
    accommodation: 'host.properties.card.actions.publishConfirmTitle',
    venue: 'listing.owner.publish.confirmTitle.venue',
    experience: 'listing.owner.publish.confirmTitle.experience'
};

/** Confirmation headline of a "publish again", per vertical. */
export const REPUBLISH_CONFIRM_TITLE_KEY: Readonly<Record<PublishVerticalSlug, string>> = {
    accommodation: 'host.properties.card.actions.republishConfirmTitle',
    venue: 'listing.owner.publish.republishConfirmTitle.venue',
    experience: 'listing.owner.publish.republishConfirmTitle.experience'
};

/** "Choose a plan" label, per vertical. */
export const PUBLISH_CHOOSE_PLAN_KEY: Readonly<Record<PublishVerticalSlug, string>> = {
    accommodation: 'host.properties.card.actions.choosePlan',
    venue: 'listing.owner.publish.choosePlan.venue',
    experience: 'listing.owner.publish.choosePlan.experience'
};
