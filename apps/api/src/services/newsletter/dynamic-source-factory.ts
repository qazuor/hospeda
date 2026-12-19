import { DrizzleDynamicSource } from '@repo/service-core';
import { createNewsletterPartnerPresencePort } from './partner-presence-port';
import { createWhatsNewSource } from './whats-new-source';

/** Compose database-backed sources and the API-owned What's New catalog. */
export function createNewsletterDynamicSource({ siteUrl }: Readonly<{ siteUrl: string }>) {
    return new DrizzleDynamicSource({
        siteUrl,
        whatsNewPort: createWhatsNewSource({}),
        partnerPresence: createNewsletterPartnerPresencePort()
    });
}
