import { DynamicBlockConfigSchema } from '@repo/schemas';
import { vi } from 'vitest';
import type { DynamicSourcePort } from '../../../../src/services/newsletter/dynamic/dynamic-source.port.js';
import type { ResolveRunInput } from '../../../../src/services/newsletter/schedule/schedule-run.types.js';
import { dynamicConfig, frozenCards } from '../dynamic/content.fixtures.js';

/** Entity IDs in candidate rank order for schedule tests. */
export const ids = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000003'
];
/** Fixed UTC slot and execution instant for the schedule fixture. */
export const now = new Date('2026-12-08T02:30:00Z');
/** Valid dynamic block with a two-edition lookback and repeat refill. */
export const block = DynamicBlockConfigSchema.parse({
    ...dynamicConfig,
    count: 4,
    minItems: 3,
    source: 'most_viewed',
    excludeRecentEditions: 2,
    fillWithRepeats: true
});

/** Build an isolated bilingual run fixture and a source fake that honors exclusions. */
export function runFixture() {
    const available = new Set(ids);
    const port = {
        fetchCandidates: vi.fn<DynamicSourcePort['fetchCandidates']>(
            async ({ excludeIds, limit }) =>
                ids.filter((id) => available.has(id) && !excludeIds.includes(id)).slice(0, limit)
        ),
        revalidate: vi.fn<DynamicSourcePort['revalidate']>(async ({ ids }) => ({
            validIds: ids.filter((id) => available.has(id)),
            dropped: ids
                .filter((id) => !available.has(id))
                .map((id) => ({ id, reason: 'not_published' }))
        })),
        loadCards: vi.fn<DynamicSourcePort['loadCards']>(
            async ({ ids }) => new Map(ids.map((id) => [id, { es: frozenCards.es }]))
        )
    };
    const input: ResolveRunInput = {
        schedule: { id: 'schedule', name: 'Digest', createdBy: 'author' },
        version: {
            id: 'version',
            contentType: 'offers',
            sendMode: 'auto',
            softCapPolicy: 'respect',
            enabledLocales: ['es', 'pt'],
            blocks: [block]
        },
        bodies: ['es', 'pt'].map((locale) => ({
            locale,
            subject: locale,
            publicName: `Public ${locale}`,
            bodyJson: {
                type: 'doc',
                content: [
                    { type: 'dynamicBlock', attrs: { blockKey: block.blockKey, config: '{}' } }
                ]
            }
        })),
        now,
        slotAt: now,
        history: [],
        port
    };
    return { input, available, port };
}
