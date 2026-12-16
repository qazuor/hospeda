import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import {
    EXPERIENCE_DEPARTURE_GRANTS,
    grantExperienceDepartures,
    meta
} from '../../src/data-migrations/0227-hos-1040-experience-departures-grant.js';

it('keeps the plan policy and reports actual insert counts', async () => {
    const execute = vi
        .fn()
        .mockResolvedValue({ rows: [{ entitlements_inserted: 2, limits_inserted: 2 }] });
    const result = await grantExperienceDepartures({
        db: { execute } as Parameters<typeof grantExperienceDepartures>[0]['db']
    });
    expect(meta.contentOnly).toBe(true);
    expect(EXPERIENCE_DEPARTURE_GRANTS).toEqual([
        { slug: 'experience-pro', limit: 5 },
        { slug: 'experience-premium', limit: UNLIMITED_LIMIT_VALUE }
    ]);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(result.counts).toEqual({ entitlementsInserted: 2, limitsInserted: 2 });
});
