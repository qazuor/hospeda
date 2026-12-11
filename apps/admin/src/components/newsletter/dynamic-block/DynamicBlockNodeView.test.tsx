import {
    applyDynamicBlockDefaults,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum
} from '@repo/schemas';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DynamicBlockNodeView, type DynamicBlockNodeViewProps } from './DynamicBlockNodeView';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('@tiptap/react', () => ({
    NodeViewWrapper: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    useEditorState: () => true
}));

afterEach(cleanup);

function renderBlock({ entityType }: { readonly entityType: NewsletterDynamicEntityTypeEnum }) {
    const isWhatsNew = entityType === NewsletterDynamicEntityTypeEnum.WHATS_NEW;
    const config = applyDynamicBlockDefaults({
        config: {
            blockKey: 'k-abcd1234',
            entityType,
            source: isWhatsNew
                ? NewsletterDynamicSourceEnum.PUBLISHED_SINCE_LAST_EDITION
                : NewsletterDynamicSourceEnum.NEWEST,
            count: isWhatsNew ? 1 : 4,
            ...(isWhatsNew ? { ifBelowMin: NewsletterIfBelowMinEnum.SKIP_RUN } : {})
        },
        dynamicBlockCount: 1
    });
    render(
        <DynamicBlockNodeView
            {...({
                node: { attrs: { blockKey: config.blockKey, config: JSON.stringify(config) } },
                editor: {}
            } as unknown as DynamicBlockNodeViewProps)}
        />
    );
}

describe('DynamicBlockNodeView entity type', () => {
    it('shows the stored WHATS_NEW entity type, not accommodations (HOS-2976)', () => {
        renderBlock({ entityType: NewsletterDynamicEntityTypeEnum.WHATS_NEW });

        expect(screen.getByText('admin-newsletter.dynamicBlock.entities.WHATS_NEW')).toBeVisible();
        expect(screen.queryByText('admin-newsletter.dynamicBlock.accommodation')).toBeNull();
    });

    it('still shows accommodations for an accommodation block', () => {
        renderBlock({ entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION });

        expect(
            screen.getByText('admin-newsletter.dynamicBlock.entities.ACCOMMODATION')
        ).toBeVisible();
    });
});
