import { existsSync } from 'node:fs';
import { trans } from '@repo/i18n';
import { PendingQueueKeySchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { QUEUE_CATALOG } from '@/features/pending-work/queue-catalog';

describe('Pending work queue catalog', () => {
    it('covers exactly the current API keys', () => {
        expect(Object.keys(QUEUE_CATALOG).sort()).toEqual(
            [...PendingQueueKeySchema.options].sort()
        );
    });

    it.each(
        PendingQueueKeySchema.options
    )('%s is translated, grouped and links to an existing list', (key) => {
        const { labelKey, urgency, to } = QUEUE_CATALOG[key];
        expect(trans.es[labelKey]).toBeTruthy();
        expect(['money', 'rest']).toContain(urgency);
        expect(
            existsSync(new URL(`../../../src/routes/_authed${to}/index.tsx`, import.meta.url))
        ).toBe(true);
    });
});
