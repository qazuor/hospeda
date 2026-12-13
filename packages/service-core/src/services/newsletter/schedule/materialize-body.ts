import type { DynamicBlockConfig, NewsletterScheduleBody } from '@repo/schemas';
import { hasDynamicBlocks } from '../dynamic/campaign-content.js';

/** Replace top-level placeholders with their immutable configuration in F1's format. */
export function materializeBody({
    bodyJson,
    blocks
}: {
    readonly bodyJson: NewsletterScheduleBody['bodyJson'];
    readonly blocks: readonly DynamicBlockConfig[];
}): NewsletterScheduleBody['bodyJson'] {
    const byKey = new Map(blocks.map((config) => [config.blockKey, config]));
    const used = new Set<string>();
    const content = bodyJson.content.map((node) => {
        if (node.content?.some((child) => hasDynamicBlocks({ doc: child }))) {
            throw new Error('Schedule dynamic blocks must be root nodes');
        }
        if (node.type !== 'dynamicBlock') return node;
        const blockKey = node.attrs?.blockKey;
        const config = typeof blockKey === 'string' ? byKey.get(blockKey) : undefined;
        if (!config || used.has(config.blockKey))
            throw new Error('Schedule body block keys do not match its version');
        used.add(config.blockKey);
        return {
            ...node,
            attrs: { ...node.attrs, blockKey: config.blockKey, config: JSON.stringify(config) }
        };
    });
    if (used.size !== blocks.length)
        throw new Error('Schedule body block keys do not match its version');
    return { ...bodyJson, content };
}
