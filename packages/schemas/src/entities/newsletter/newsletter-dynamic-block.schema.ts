import { z } from 'zod';

/** Maximum number of blocks a scheduled edition can pass to campaign dispatch. */
export const MAX_NEWSLETTER_DYNAMIC_BLOCKS = 20;

import {
    ENABLED_DYNAMIC_ENTITY_TYPES,
    NewsletterDynamicEntityTypeEnum
} from '../../enums/newsletter-dynamic-entity-type.enum.js';
import { NewsletterDynamicSourceEnum } from '../../enums/newsletter-dynamic-source.enum.js';
import { NewsletterIfBelowMinEnum } from '../../enums/newsletter-if-below-min.enum.js';

const listingSources = [
    NewsletterDynamicSourceEnum.MOST_VIEWED,
    NewsletterDynamicSourceEnum.NEWEST,
    NewsletterDynamicSourceEnum.TOP_RATED,
    NewsletterDynamicSourceEnum.FEATURED
] as const;

/** Declared source support, including the reserved accommodation featured option. */
export const DYNAMIC_SOURCES_BY_ENTITY_TYPE: Readonly<
    Record<NewsletterDynamicEntityTypeEnum, readonly NewsletterDynamicSourceEnum[]>
> = {
    [NewsletterDynamicEntityTypeEnum.ACCOMMODATION]: listingSources,
    [NewsletterDynamicEntityTypeEnum.VENUE]: listingSources,
    [NewsletterDynamicEntityTypeEnum.POST]: [],
    [NewsletterDynamicEntityTypeEnum.EVENT]: [],
    [NewsletterDynamicEntityTypeEnum.EXPERIENCE]: listingSources,
    [NewsletterDynamicEntityTypeEnum.PARTNER]: [],
    [NewsletterDynamicEntityTypeEnum.WHATS_NEW]: [
        NewsletterDynamicSourceEnum.PUBLISHED_SINCE_LAST_EDITION
    ]
};

/** Whether a declared source is reserved but not yet implemented for this type. */
export function isDynamicSourceReserved(input: {
    readonly entityType: NewsletterDynamicEntityTypeEnum;
    readonly source: NewsletterDynamicSourceEnum;
}): boolean {
    return (
        input.entityType === NewsletterDynamicEntityTypeEnum.ACCOMMODATION &&
        input.source === NewsletterDynamicSourceEnum.FEATURED
    );
}

/** Configuration stored inline in campaign documents and template block versions. */
export const DynamicBlockConfigSchema = z
    .object({
        blockKey: z.string().regex(/^[a-z0-9-]{8,64}$/),
        entityType: z.nativeEnum(NewsletterDynamicEntityTypeEnum),
        source: z.nativeEnum(NewsletterDynamicSourceEnum),
        count: z.number().int().min(1).max(12),
        params: z
            .object({
                windowDays: z.number().int().min(1).max(90).optional(),
                minReviews: z.number().int().min(1).max(100).optional(),
                destinationId: z.string().uuid().optional()
            })
            .strict(),
        minItems: z.number().int().min(1),
        ifBelowMin: z.nativeEnum(NewsletterIfBelowMinEnum),
        excludeRecentEditions: z.number().int().min(0).max(12),
        fillWithRepeats: z.boolean()
    })
    .superRefine((config, ctx) => {
        if (config.entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW) {
            if (config.minItems !== 1) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['minItems'],
                    message: 'WHATS_NEW_REQUIRES_MIN_ITEMS_ONE'
                });
            }
            if (config.ifBelowMin !== NewsletterIfBelowMinEnum.SKIP_RUN) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['ifBelowMin'],
                    message: 'WHATS_NEW_REQUIRES_SKIP_RUN'
                });
            }
        } else if (config.minItems > config.count) {
            ctx.addIssue({
                code: 'custom',
                path: ['minItems'],
                message: 'minItems must not exceed count'
            });
        }
        if (isDynamicSourceReserved(config)) {
            ctx.addIssue({
                code: 'custom',
                path: ['source'],
                message: 'FEATURED_SOURCE_DISABLED'
            });
        }
        if (!ENABLED_DYNAMIC_ENTITY_TYPES.includes(config.entityType)) {
            ctx.addIssue({
                code: 'custom',
                path: ['entityType'],
                message: 'ENTITY_TYPE_NOT_ENABLED'
            });
        }
        if (!DYNAMIC_SOURCES_BY_ENTITY_TYPE[config.entityType].includes(config.source)) {
            ctx.addIssue({
                code: 'custom',
                path: ['source'],
                message: 'SOURCE_NOT_SUPPORTED_FOR_ENTITY'
            });
        }
    });

/** Validated configuration for one newsletter dynamic block. */
export type DynamicBlockConfig = z.infer<typeof DynamicBlockConfigSchema>;
