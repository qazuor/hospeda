import { compileMarkdown } from '@repo/help/markdown';
import { type Locale, trans } from '@repo/i18n';
import { sanitizeEmailHtml } from '@repo/notifications';
import { WHATS_NEW_SECTIONS, type WhatsNewEntry } from '@repo/schemas';
import type { DynamicSourcePort, LocalizedCard, WhatsNewEdition } from '@repo/service-core';
import { whatsNewEntries } from '../../data/whats-new/whats-new';
import { uuidv5 } from '../../lib/analytics-event-uuid';
import {
    filterEntriesByPublishedAt,
    filterEntriesByRole,
    resolveEntryLocale
} from '../../utils/whats-new/whats-new.helpers';

/**
 * How many days before a template's activation its first edition still looks back.
 *
 * Owner decision (2026-12-11, HOS-2979): the first What's New edition must also mail the
 * entries published in the week before activation, which would otherwise never be sent.
 * The window lower bound is `activatedAt - WHATS_NEW_ACTIVATION_LOOKBACK_DAYS`.
 *
 * It applies uniformly to every edition, which is safe: an entry already mailed by an
 * earlier edition of the same schedule is excluded by acknowledgement dedup
 * (`findAcknowledgedWhatsNewIds`), so the wider window never causes a resend.
 */
export const WHATS_NEW_ACTIVATION_LOOKBACK_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

const ITEM_NAMESPACE = '601a381f-53f4-4b5e-9947-0977ebb0e644';

/**
 * Heading shown above a What's New section in the email (HOS-2985).
 * Falls back to `es` when a locale has no copy, so a heading is never empty.
 */
function sectionHeading({
    entry,
    locale
}: Readonly<{ entry: WhatsNewEntry; locale: Locale }>): string {
    const key = `newsletter.whatsNewSections.${entry.section}` as const;
    return trans[locale][key] || trans.es[key] || entry.section;
}

/**
 * Apply the digest audience rule, including the tourist audience for every recipient.
 *
 * TODO(HOS-2986): temporary exception to "roles decides visibility, section only groups". HOS-2986 replaces it with a provider role or marker, or computed audiences.
 * The `provider` section skips `roles` inside `filterEntriesByRole`.
 */
export function isWhatsNewEntryVisible({
    entry,
    recipientRoles
}: Readonly<{
    entry: WhatsNewEntry;
    recipientRoles: readonly string[];
}>): boolean {
    return filterEntriesByRole({ entries: [entry], roles: [...recipientRoles, 'USER'] }).length > 0;
}

/**
 * Adapt the API-owned catalog to the recurring newsletter resolver.
 * Dispatch keeps the newest 50 unsent entries per segment. Overflow stays eligible
 * for the next edition. HOS-2951 tracks ordering by importance.
 */
export function createWhatsNewSource({
    entries = whatsNewEntries
}: Readonly<{
    entries?: readonly WhatsNewEntry[];
}>): DynamicSourcePort {
    // Selection and run history persist UUIDs, while catalog IDs are stable slugs.
    const itemId = (entry: WhatsNewEntry) => uuidv5({ namespace: ITEM_NAMESPACE, name: entry.id });
    const byId = new Map(entries.map((entry) => [itemId(entry), entry]));
    function publishedForEdition(edition: WhatsNewEdition | undefined) {
        if (!edition) return [];
        const windowStart =
            edition.activatedAt.getTime() - WHATS_NEW_ACTIVATION_LOOKBACK_DAYS * DAY_MS;
        return filterEntriesByPublishedAt({
            entries,
            now: edition.slotAt.toISOString()
        }).filter(({ publishedAt }) => Date.parse(publishedAt) >= windowStart);
    }
    return {
        async fetchCandidates({ whatsNewEdition, excludeIds, limit, audienceRoles = [] }) {
            const excluded = new Set(excludeIds);
            return publishedForEdition(whatsNewEdition)
                .filter((entry) => isWhatsNewEntryVisible({ entry, recipientRoles: audienceRoles }))
                .sort(
                    (a, b) =>
                        Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
                        a.id.localeCompare(b.id)
                )
                .map(itemId)
                .filter((id) => !excluded.has(id))
                .slice(0, limit);
        },
        async revalidate({ ids, whatsNewEdition, audienceRoles = [] }) {
            const published = new Set(publishedForEdition(whatsNewEdition).map(itemId));
            const validIds: string[] = [];
            const dropped: {
                id: string;
                reason: 'deleted' | 'not_published';
            }[] = [];
            for (const id of ids) {
                const entry = byId.get(id);
                if (!entry) dropped.push({ id, reason: 'deleted' });
                else if (!published.has(id)) dropped.push({ id, reason: 'not_published' });
                else if (isWhatsNewEntryVisible({ entry, recipientRoles: audienceRoles }))
                    validIds.push(id);
                else {
                    dropped.push({ id, reason: 'not_published' });
                }
            }
            return {
                validIds,
                dropped
            };
        },
        async loadCards({ ids, locales, audienceRoles = [] }) {
            const cards = new Map<string, LocalizedCard>();
            for (const id of ids) {
                const entry = byId.get(id);
                if (!entry || !isWhatsNewEntryVisible({ entry, recipientRoles: audienceRoles }))
                    continue;
                cards.set(
                    id,
                    Object.fromEntries(
                        locales.map((locale) => [
                            locale,
                            {
                                name: resolveEntryLocale({ field: entry.title, locale }),
                                summary: '',
                                bodyHtml: sanitizeEmailHtml(
                                    compileMarkdown({
                                        markdown: resolveEntryLocale({ field: entry.body, locale })
                                    })
                                ),
                                imageUrl: entry.image ?? null,
                                url: '',
                                section: {
                                    key: entry.section,
                                    rank: WHATS_NEW_SECTIONS.indexOf(entry.section),
                                    title: sectionHeading({ entry, locale })
                                }
                            }
                        ])
                    )
                );
            }
            return cards;
        }
    };
}
