import type { PendingSource } from '../pending-source';

/** Counts incomplete drafts and links the grouped item to the first draft's hub. */
export function createDraftMissingPublishDataSource(input: {
    readonly findIncompleteDrafts: (input: {
        readonly userId: string;
    }) => Promise<readonly string[]>;
}): PendingSource {
    return {
        kind: 'draft_missing_publish_data',
        severity: 'warning',
        href: '/mi-cuenta',
        appliesTo: () => true,
        count: async ({ actor }) => {
            const hrefs = await input.findIncompleteDrafts({ userId: actor.id });
            const href = hrefs[0];
            return href === undefined ? { count: 0 } : { count: hrefs.length, href };
        }
    };
}
