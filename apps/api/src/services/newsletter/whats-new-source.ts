import { compileMarkdown } from '@repo/help/markdown';
import { sanitizeEmailHtml } from '@repo/notifications';
import type { WhatsNewEntry } from '@repo/schemas';
import type { DynamicEditionWindow, DynamicSourcePort, LocalizedCard } from '@repo/service-core';
import { whatsNewEntries } from '../../data/whats-new/whats-new';
import { uuidv5 } from '../../lib/analytics-event-uuid';
import {
    filterEntriesByPublishedAt,
    filterEntriesByRole,
    resolveEntryLocale
} from '../../utils/whats-new/whats-new.helpers';

const ITEM_NAMESPACE = '601a381f-53f4-4b5e-9947-0977ebb0e644';

/** Apply the digest audience rule, including the tourist audience for every recipient. */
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
 * Dispatch keeps only the newest 50 entries in a locale's window and logs overflow.
 * Once that locale's handoff is acknowledged, older overflow is not retried.
 */
export function createWhatsNewSource({
    entries = whatsNewEntries
}: Readonly<{
    entries?: readonly WhatsNewEntry[];
}>): DynamicSourcePort {
    // Selection and run history persist UUIDs, while catalog IDs are stable slugs.
    const itemId = (entry: WhatsNewEntry) => uuidv5({ namespace: ITEM_NAMESPACE, name: entry.id });
    const byId = new Map(entries.map((entry) => [itemId(entry), entry]));
    function inWindow(window: DynamicEditionWindow | undefined, catalog: readonly WhatsNewEntry[]) {
        if (!window) return [];
        return filterEntriesByPublishedAt({
            entries: catalog,
            now: window.slotAt.toISOString()
        }).filter(({ publishedAt }) => Date.parse(publishedAt) > window.watermark.getTime());
    }
    return {
        async fetchCandidates({ editionWindow, excludeIds, limit, audienceRoles = [] }) {
            const excluded = new Set(excludeIds);
            return inWindow(editionWindow, entries)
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
        async revalidate({ ids, editionWindow, audienceRoles = [] }) {
            const published = new Set(inWindow(editionWindow, entries).map(itemId));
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
                                url: ''
                            }
                        ])
                    )
                );
            }
            return cards;
        }
    };
}
