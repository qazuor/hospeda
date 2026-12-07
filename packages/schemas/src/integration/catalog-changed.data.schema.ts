import { z } from 'zod';

/**
 * `data` of `catalog.changed` (contract v1, catalog section). `subject.userId` is
 * null; `subject.vertical` is the affected vertical or null.
 */
export const CatalogChangedDataSchema = z
    .object({
        reason: z.enum([
            'price_set',
            'plan_published',
            'plan_retired',
            'addon_published',
            'addon_retired'
        ])
    })
    .strict();

/** `data` of `catalog.changed`. */
export type CatalogChangedData = z.infer<typeof CatalogChangedDataSchema>;
