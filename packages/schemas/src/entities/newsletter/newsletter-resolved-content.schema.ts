import type { TiptapNode } from '@repo/utils';
import { z } from 'zod';
import { NewsletterDynamicEntityTypeEnum } from '../../enums/newsletter-dynamic-entity-type.enum.js';

const nodeSchema: z.ZodType<TiptapNode> = z
    .lazy(() =>
        z.object({
            type: z.string(),
            content: z.array(nodeSchema).optional(),
            text: z.string().optional(),
            attrs: z
                .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
                .optional(),
            marks: z
                .array(
                    z.object({
                        type: z.enum(['bold', 'italic', 'link', 'code', 'underline', 'strike']),
                        attrs: z.record(z.string(), z.string().nullable()).optional()
                    })
                )
                .optional()
        })
    )
    // Document the node without expanding its recursive children in OpenAPI.
    // Runtime parsing still validates every descendant against the full schema.
    .meta({
        type: 'object',
        description: 'TipTap editor node; content may contain nested nodes of the same shape.',
        required: ['type'],
        properties: { type: { type: 'string' } }
    });

/** Newsletter editor document; dynamic configuration is validated separately by the resolver. */
export const NewsletterDocumentSchema = z.object({
    type: z.literal('doc'),
    content: z.array(nodeSchema).default([])
});

const cardSchema = z.object({
    name: z.string(),
    summary: z.string(),
    bodyHtml: z.string().optional(),
    imageUrl: z.string().nullable(),
    url: z.string(),
    /**
     * Optional grouping heading (What's New, HOS-2985). Cards sharing a `key`
     * render under one localized `title`, groups ordered by `rank`.
     */
    section: z
        .object({
            key: z.string().min(1),
            rank: z.number().int().nonnegative(),
            title: z.string().min(1)
        })
        .optional()
});
const blockSchema = z.object({
    blockKey: z.string().min(1),
    // Snapshots created before listing CTAs carried this value only in the document.
    entityType: z.nativeEnum(NewsletterDynamicEntityTypeEnum).optional(),
    hidden: z.boolean(),
    itemIds: z.array(z.string()),
    cards: z.record(
        z.string(),
        z.object({
            es: cardSchema.optional(),
            en: cardSchema.optional(),
            pt: cardSchema.optional()
        })
    )
});

/** Versioned JSONB snapshot shared by dispatch, rendering and campaign responses. */
export const ResolvedNewsletterContentSchema = z.object({
    version: z.literal(1),
    doc: NewsletterDocumentSchema,
    blocks: z.array(blockSchema)
});

/** Frozen document and localized cards stored at dispatch. */
export type ResolvedNewsletterContent = z.infer<typeof ResolvedNewsletterContentSchema>;

/**
 * Response contract for a stored snapshot. Same envelope as
 * {@link ResolvedNewsletterContentSchema}, but the document nodes are not
 * described recursively: the OpenAPI generator cannot expand a recursive
 * `z.lazy` schema (it overflows the stack). Writes and rendering keep the
 * strict recursive validation.
 */
export const ResolvedNewsletterContentResponseSchema = z.object({
    version: z.literal(1),
    doc: z.object({ type: z.literal('doc'), content: z.array(z.unknown()) }).passthrough(),
    blocks: z.array(blockSchema)
});

/** Shared dynamic-block resolver report used by preview, simulation and run history. */
export const CampaignResolutionReportSchema = z.object({
    blocks: z.array(
        z.object({
            blockKey: z.string(),
            candidates: z.array(z.string()),
            dropped: z.array(
                z.object({
                    id: z.string(),
                    reason: z.enum([
                        'not_published',
                        'deleted',
                        'below_min_reviews',
                        'destination_mismatch',
                        'claimed_by_earlier_block'
                    ])
                })
            ),
            repeatsUsed: z.number().int().nonnegative(),
            belowMin: z.boolean(),
            action: z.enum(['send', 'skip_run', 'hide_block', 'send_anyway'])
        })
    )
});
