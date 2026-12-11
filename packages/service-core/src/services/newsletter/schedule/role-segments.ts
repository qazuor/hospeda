import { createHash } from 'node:crypto';
import { NewsletterSubscriberModel } from '@repo/db';
import { NewsletterScheduleLocaleSchema, WHATS_NEW_PROVIDER_AUDIENCE } from '@repo/schemas';
import type { DynamicSourcePort } from '../dynamic/dynamic-source.port.js';
import { resolveBlocks } from '../dynamic/resolve-blocks.js';
import { bindEditionPort } from './edition-port.js';
import type { PlannedCampaign, ResolveRunInput } from './schedule-run.types.js';

/** Apply the same audience during planning and dispatch revalidation. */
export function bindAudience({
    port,
    roles
}: {
    readonly port: DynamicSourcePort;
    readonly roles: readonly string[];
}): DynamicSourcePort {
    return {
        fetchCandidates: (input) => port.fetchCandidates({ ...input, audienceRoles: roles }),
        revalidate: (input) => port.revalidate({ ...input, audienceRoles: roles }),
        loadCards: (input) => port.loadCards({ ...input, audienceRoles: roles })
    };
}

/** Resolve once per distinct role set, then merge only identical visible selections per block. */
export async function planRoleSegments(
    input: ResolveRunInput & {
        readonly editionPorts: Map<PlannedCampaign['locale'], DynamicSourcePort>;
    }
) {
    const { schedule, version } = input;
    const model = new NewsletterSubscriberModel();
    const locales = version.enabledLocales
        .map((locale) => NewsletterScheduleLocaleSchema.parse(locale))
        .filter((locale) => input.bodies.some((body) => body.locale === locale));
    const audiences = await Promise.all(
        locales.map(async (locale) => ({
            locale,
            ...(await model.findEligibleForCampaign({
                audience: {
                    localeFilter: locale,
                    contentType: version.contentType,
                    excludeOptedOutOfScheduleId: schedule.id,
                    ...(version.softCapPolicy === 'respect'
                        ? { weeklyCap: input.weeklyCap ?? 2, deliveredReferenceAt: input.now }
                        : {})
                }
            }))
        }))
    );
    const roleRows = await model.findAudienceRoles({
        recipientIds: audiences.flatMap(({ eligibleIds }) => eligibleIds)
    });
    const bySubscriber = new Map<string, string[]>();
    for (const { subscriberId, role } of roleRows) {
        const roles = bySubscriber.get(subscriberId) ?? ['USER'];
        roles.push(role);
        bySubscriber.set(subscriberId, roles);
    }
    // TODO(HOS-2986): temporary exception to "roles decides visibility, section only groups". HOS-2986 replaces it with a provider role or marker, or computed audiences.
    // HOS-2985: a provider has no role, so ownership of a live host-trade listing is
    // read from the data, once per batch, and joins the audience as a synthetic
    // marker. It splits segments exactly like a role would.
    // Only What's New editions have a `provider` section to show, so every other
    // newsletter skips the lookup.
    const providerIds = version.blocks.some(({ entityType }) => entityType === 'WHATS_NEW')
        ? await model.findProviderSubscriberIds({
              recipientIds: audiences.flatMap(({ eligibleIds }) => eligibleIds)
          })
        : [];
    for (const subscriberId of providerIds) {
        const roles = bySubscriber.get(subscriberId) ?? ['USER'];
        roles.push(WHATS_NEW_PROVIDER_AUDIENCE);
        bySubscriber.set(subscriberId, roles);
    }
    return Promise.all(
        audiences.map(async ({ locale, eligibleIds }) => {
            const roleGroups = new Map<string, string[]>();
            for (const id of eligibleIds) {
                const key = [...new Set(bySubscriber.get(id) ?? ['USER'])].sort().join(',');
                const ids = roleGroups.get(key) ?? [];
                ids.push(id);
                roleGroups.set(key, ids);
            }
            const port = version.blocks.some(({ entityType }) => entityType === 'WHATS_NEW')
                ? bindEditionPort({ ...input, locale })
                : input.port;
            input.editionPorts.set(locale, port);
            const segments = new Map<
                string,
                {
                    recipientIds: string[];
                    audienceRoles: string[];
                    resolution: Awaited<ReturnType<typeof resolveBlocks>>;
                }
            >();
            let belowMin = false;
            for (const [key, ids] of roleGroups) {
                const roles = key.split(',');
                const resolution = await resolveBlocks({
                    blocks: version.blocks,
                    phase: 'generate',
                    now: input.now,
                    history: input.history,
                    locales: [locale],
                    port: bindAudience({ port, roles })
                });
                if (resolution.decision === 'skip_run') {
                    belowMin = true;
                    continue;
                }
                // Resolution preserves config order. Keep empty blocks in the key so that
                // a repeated card in one block cannot mask its absence from another.
                const visibleByBlock = resolution.blocks.map(
                    ({ blockKey, hidden, itemIds }) =>
                        [blockKey, hidden ? [] : [...itemIds].sort()] as const
                );
                if (visibleByBlock.every(([, itemIds]) => itemIds.length === 0)) continue;
                const segmentKey = createHash('sha256')
                    .update(JSON.stringify(visibleByBlock))
                    .digest('hex');
                const existing = segments.get(segmentKey);
                if (existing) for (const id of ids) existing.recipientIds.push(id);
                else
                    segments.set(segmentKey, {
                        recipientIds: ids,
                        audienceRoles: roles,
                        resolution
                    });
            }
            return { locale, belowMin, segments };
        })
    );
}
