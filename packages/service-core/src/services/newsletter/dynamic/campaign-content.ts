import type { NewsletterPreviewSelection, ResolvedNewsletterContent } from '@repo/schemas';
import {
    DynamicBlockConfigSchema,
    NewsletterDocumentSchema,
    ResolvedNewsletterContentSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types/index.js';
import { DynamicResolutionError } from './dynamic-resolution.error.js';
import type { DynamicSourcePort } from './dynamic-source.port.js';
import { buildCurrentFromPreviewSelection } from './preview-selection.js';
import type { BlockHistoryEntry, ResolutionReport } from './resolution.types.js';
import { resolveBlocks } from './resolve-blocks.js';

export type { ResolvedNewsletterContent } from '@repo/schemas';
export { NewsletterDocumentSchema, ResolvedNewsletterContentSchema } from '@repo/schemas';

/** Detect dynamic nodes recursively so malformed nested blocks also fail closed. */
export function hasDynamicBlocks({ doc }: { readonly doc: unknown }): boolean {
    if (!doc || typeof doc !== 'object') return false;
    if ('type' in doc && doc.type === 'dynamicBlock') return true;
    return (
        'content' in doc &&
        Array.isArray(doc.content) &&
        doc.content.some((node: unknown) => hasDynamicBlocks({ doc: node }))
    );
}

function hasWhatsNew(doc: unknown): boolean {
    if (!doc || typeof doc !== 'object') return false;
    if ('type' in doc && doc.type === 'dynamicBlock' && 'attrs' in doc) {
        const { attrs } = doc;
        if (
            attrs &&
            typeof attrs === 'object' &&
            'config' in attrs &&
            typeof attrs.config === 'string'
        ) {
            try {
                const config: unknown = JSON.parse(attrs.config);
                if (
                    config &&
                    typeof config === 'object' &&
                    'entityType' in config &&
                    config.entityType === 'WHATS_NEW'
                )
                    return true;
            } catch {
                // Malformed configs retain the usual dynamic-content validation path.
            }
        }
    }
    return 'content' in doc && Array.isArray(doc.content) && doc.content.some(hasWhatsNew);
}

/** Reject template-only blocks before a manual campaign can be persisted or resolved. */
export function assertManualCampaignContent({ doc }: { readonly doc: unknown }): void {
    if (hasWhatsNew(doc)) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'What’s New is only available in recurring newsletter templates',
            undefined,
            'WHATS_NEW_TEMPLATE_ONLY'
        );
    }
}

/** Resolve a manual campaign without writes; callers own the persistence transaction. */
export async function resolveCampaignContent(input: {
    readonly doc: unknown;
    readonly port?: DynamicSourcePort;
    readonly now: Date;
    readonly previewSelection?: NewsletterPreviewSelection;
    readonly allowWhatsNew?: boolean;
    readonly runSnapshot?: Readonly<{ bodyJson: unknown }>;
}): Promise<ResolvedNewsletterContent | null> {
    return (await resolveCampaignContentWithReport(input)).content;
}

/** Resolve through the send path while retaining diagnostics for a write-free preview. */
export async function resolveCampaignContentWithReport(input: {
    readonly doc: unknown;
    readonly port?: DynamicSourcePort;
    readonly now: Date;
    readonly previewSelection?: NewsletterPreviewSelection;
    readonly history?: readonly BlockHistoryEntry[];
    readonly allowWhatsNew?: boolean;
    readonly runSnapshot?: Readonly<{ bodyJson: unknown }>;
    readonly pinSelection?: boolean;
}): Promise<{
    readonly content: ResolvedNewsletterContent | null;
    readonly report: ResolutionReport;
}> {
    // Run actions use the materialized edition; only engine dispatch may resolve a live run.
    if (input.runSnapshot) {
        if (input.runSnapshot.bodyJson == null) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'This run campaign does not have a frozen content snapshot',
                undefined,
                'RUN_CAMPAIGN_NOT_FROZEN'
            );
        }
        const content = ResolvedNewsletterContentSchema.parse(input.runSnapshot.bodyJson);
        return {
            content,
            report: {
                blocks: content.blocks.map(({ blockKey, itemIds, hidden }) => ({
                    blockKey,
                    candidates: itemIds,
                    dropped: [],
                    repeatsUsed: 0,
                    belowMin: hidden,
                    action: hidden ? 'hide_block' : 'send'
                }))
            }
        };
    }
    if (!input.allowWhatsNew) assertManualCampaignContent(input);
    if (!hasDynamicBlocks({ doc: input.doc })) return { content: null, report: { blocks: [] } };
    try {
        return await resolveDynamicContent(input);
    } catch (error) {
        if (
            error instanceof z.ZodError ||
            error instanceof SyntaxError ||
            (error instanceof DynamicResolutionError &&
                error.code === 'DUPLICATE_DYNAMIC_BLOCK_KEY')
        ) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'Invalid dynamic block configuration',
                undefined,
                'INVALID_DYNAMIC_BLOCK'
            );
        }
        throw error;
    }
}

async function resolveDynamicContent(input: {
    readonly doc: unknown;
    readonly port?: DynamicSourcePort;
    readonly now: Date;
    readonly previewSelection?: NewsletterPreviewSelection;
    readonly history?: readonly BlockHistoryEntry[];
    readonly pinSelection?: boolean;
}): Promise<{ readonly content: ResolvedNewsletterContent; readonly report: ResolutionReport }> {
    const doc = NewsletterDocumentSchema.parse(input.doc);
    const blocks = doc.content
        .filter((node) => node.type === 'dynamicBlock')
        .map((node) => {
            const config = DynamicBlockConfigSchema.parse(
                JSON.parse(String(node.attrs?.config ?? 'null'))
            );
            if (config.blockKey !== node.attrs?.blockKey) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Dynamic block key does not match its configuration',
                    undefined,
                    'INVALID_DYNAMIC_BLOCK'
                );
            }
            return config;
        });
    if (
        doc.content.some((node) => node.type !== 'dynamicBlock' && hasDynamicBlocks({ doc: node }))
    ) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Dynamic blocks must be root nodes',
            undefined,
            'INVALID_DYNAMIC_BLOCK'
        );
    }
    if (!input.port) {
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'Dynamic source port is not configured',
            undefined,
            'DYNAMIC_SOURCE_NOT_CONFIGURED'
        );
    }
    const result = await resolveBlocks({
        blocks,
        phase: 'send',
        now: input.now,
        history: input.history ?? [],
        current: buildCurrentFromPreviewSelection({
            previewSelection: input.previewSelection,
            pinSelection: input.pinSelection,
            blockKeys: blocks.map((block) => block.blockKey)
        }),
        locales: ['es', 'en', 'pt'],
        port: input.port
    });
    if (result.decision === 'skip_run') {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Dynamic block has fewer eligible items than its minimum',
            { statusCode: 422, report: result.report },
            'DYNAMIC_BLOCK_BELOW_MIN'
        );
    }
    if (input.pinSelection) {
        const expected = new Map(
            input.previewSelection?.map(({ blockKey, itemIds }) => [blockKey, itemIds])
        );
        if (
            result.blocks.some(
                ({ blockKey, hidden, itemIds }) =>
                    JSON.stringify(hidden ? [] : itemIds) !== JSON.stringify(expected.get(blockKey))
            )
        ) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'The selected segment content is no longer eligible',
                undefined,
                'DYNAMIC_SELECTION_STALE'
            );
        }
    }
    const content = ResolvedNewsletterContentSchema.parse({
        version: 1,
        doc,
        blocks: result.blocks.map(({ blockKey, entityType, hidden, itemIds, cards }) => ({
            blockKey,
            entityType,
            hidden,
            itemIds: [...itemIds],
            cards: Object.fromEntries(cards)
        }))
    });
    return { content, report: result.report };
}
