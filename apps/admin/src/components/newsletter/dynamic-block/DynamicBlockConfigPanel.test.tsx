import {
    applyDynamicBlockDefaults,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum
} from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DynamicBlockConfigPanel } from './DynamicBlockConfigPanel';

vi.mock('@/components/selects/DestinationSelect', () => ({ DestinationSelect: () => <div /> }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) =>
            key === 'admin-newsletter.dynamicBlock.comingSoon'
                ? 'Próximamente'
                : key.split('.').at(-1)
    })
}));

const selection = {
    blockKey: 'block-one',
    ifBelowMinManual: false,
    config: applyDynamicBlockDefaults({
        config: {
            blockKey: 'block-one',
            entityType: NewsletterDynamicEntityTypeEnum.ACCOMMODATION,
            source: NewsletterDynamicSourceEnum.NEWEST,
            count: 4
        },
        dynamicBlockCount: 1
    })
};

describe('DynamicBlockConfigPanel', () => {
    it('offers What’s New and its source among seven enabled entity types', async () => {
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                allowWhatsNew
                dynamicBlockCount={1}
                onSave={vi.fn()}
            />
        );
        fireEvent.click(screen.getByLabelText('entityType'));
        const options = await screen.findAllByRole('option');
        const entities = options.filter((option) =>
            option.hasAttribute('data-radix-collection-item')
        );
        expect(
            entities.filter((option) => option.getAttribute('aria-disabled') === 'true')
        ).toHaveLength(0);
        expect(screen.queryAllByText('Próximamente')).toHaveLength(0);
        for (const type of ['POST', 'EVENT', 'PARTNER']) {
            expect(screen.getByRole('option', { name: new RegExp(type) })).not.toHaveAttribute(
                'aria-disabled',
                'true'
            );
        }
        const news = screen.getByRole('option', { name: 'WHATS_NEW' });
        expect(news).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(news);
        expect(screen.getByLabelText('source')).toHaveValue('published_since_last_edition');
        expect(screen.getByRole('option', { name: 'published_since_last_edition' })).toBeEnabled();
        expect(entities).toHaveLength(7);
    });

    it.each([
        'VENUE',
        'EXPERIENCE'
    ])('selects %s and saves its featured source', async (entityType) => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );

        fireEvent.click(screen.getByLabelText('entityType'));
        const option = await screen.findByRole('option', { name: entityType });
        expect(option).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(option);
        expect(screen.getByRole('option', { name: 'featured' })).toBeEnabled();
        fireEvent.change(screen.getByLabelText('source'), { target: { value: 'featured' } });
        fireEvent.click(screen.getByRole('button', { name: 'save' }));

        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    config: expect.objectContaining({ entityType, source: 'featured' })
                })
            )
        );
    });

    it('fixes the What’s New minimum and skip policy even after switching from a manual policy', async () => {
        render(
            <DynamicBlockConfigPanel
                selection={{ ...selection, config: { ...selection.config, minItems: 2 } }}
                allowWhatsNew
                dynamicBlockCount={2}
                onSave={vi.fn()}
            />
        );
        fireEvent.change(screen.getByLabelText('ifBelowMin'), { target: { value: 'send_anyway' } });
        fireEvent.click(screen.getByLabelText('entityType'));
        fireEvent.click(await screen.findByRole('option', { name: 'WHATS_NEW' }));

        const minimum = screen.getByLabelText('minItems');
        const policy = screen.getByLabelText('ifBelowMin');
        expect(minimum).toHaveValue(1);
        expect(minimum).toBeDisabled();
        expect(policy).toHaveValue('skip_run');
        expect(policy).toBeDisabled();
        expect.soft(screen.queryByLabelText('count')).not.toBeInTheDocument();
        expect.soft(screen.queryByLabelText('excludeRecentEditions')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('fillWithRepeats')).not.toBeInTheDocument();
    });

    it.each(['', '0'])('saves What’s New after the listing count was set to %j', async (value) => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                allowWhatsNew
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        fireEvent.change(screen.getByLabelText('source'), { target: { value: 'most_viewed' } });
        fireEvent.change(screen.getByLabelText('count'), { target: { value } });

        fireEvent.click(screen.getByLabelText('entityType'));
        fireEvent.click(await screen.findByRole('option', { name: 'WHATS_NEW' }));
        fireEvent.click(screen.getByRole('button', { name: 'save' }));

        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    config: expect.objectContaining({
                        entityType: NewsletterDynamicEntityTypeEnum.WHATS_NEW,
                        count: 1,
                        excludeRecentEditions: 0,
                        fillWithRepeats: false
                    })
                })
            )
        );
    });

    it('shows featured for accommodations and the two content sources for posts', () => {
        const { rerender } = render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={vi.fn()}
            />
        );
        expect(screen.getByLabelText('source').querySelectorAll('option')).toHaveLength(4);
        expect(screen.getByRole('option', { name: 'featured' })).toBeEnabled();
        rerender(
            <DynamicBlockConfigPanel
                key="post"
                selection={{
                    ...selection,
                    ifBelowMinManual: true,
                    config: {
                        ...selection.config,
                        entityType: NewsletterDynamicEntityTypeEnum.POST
                    }
                }}
                dynamicBlockCount={1}
                onSave={vi.fn()}
            />
        );
        expect(screen.getByLabelText('source').querySelectorAll('option')).toHaveLength(2);
        expect(screen.getByRole('option', { name: 'newest' })).toBeEnabled();
        expect(screen.getByRole('option', { name: 'most_viewed' })).toBeEnabled();
    });

    it.each([
        'POST',
        'EVENT',
        'PARTNER'
    ])('selects and saves %s with newest', async (entityType) => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );

        fireEvent.click(screen.getByLabelText('entityType'));
        const option = await screen.findByRole('option', { name: entityType });
        expect(option).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(option);
        expect(screen.getByLabelText('source')).toHaveValue('newest');
        fireEvent.click(screen.getByRole('button', { name: 'save' }));

        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    config: expect.objectContaining({ entityType, source: 'newest' })
                })
            )
        );
    });

    it('saves featured for the default accommodation entity', async () => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );

        fireEvent.change(screen.getByLabelText('source'), { target: { value: 'featured' } });
        fireEvent.click(screen.getByRole('button', { name: 'save' }));

        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    config: expect.objectContaining({
                        entityType: 'ACCOMMODATION',
                        source: 'featured'
                    })
                })
            )
        );
    });

    it('applies source defaults and only shows relevant source parameters', async () => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        fireEvent.change(screen.getByLabelText('source'), { target: { value: 'most_viewed' } });
        expect(screen.getByLabelText('windowDays')).toHaveValue(30);
        expect(screen.getByLabelText('excludeRecentEditions')).toHaveValue(2);
        expect(screen.getByLabelText('fillWithRepeats')).toBeChecked();
        fireEvent.change(screen.getByLabelText('source'), { target: { value: 'top_rated' } });
        expect(screen.queryByLabelText('windowDays')).not.toBeInTheDocument();
        expect(screen.getByLabelText('minReviews')).toHaveValue(3);
        fireEvent.click(screen.getByRole('button', { name: 'save' }));
        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    config: expect.objectContaining({
                        source: 'top_rated',
                        params: { minReviews: 3 },
                        excludeRecentEditions: 3
                    })
                })
            )
        );
    });

    it('shows a field error and does not save when minimum exceeds count', async () => {
        const onSave = vi.fn();
        render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        fireEvent.change(screen.getByLabelText('minItems'), { target: { value: '5' } });
        fireEvent.click(screen.getByRole('button', { name: 'save' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('invalidField');
        expect(screen.getByLabelText('minItems')).toHaveAttribute('aria-invalid', 'true');
        expect(onSave).not.toHaveBeenCalled();
    });

    it('recomputes automatic policy on count changes but preserves manual intent', async () => {
        const onSave = vi.fn();
        const { rerender } = render(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        expect(screen.getByLabelText('ifBelowMin')).toHaveValue('skip_run');
        rerender(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={2}
                onSave={onSave}
            />
        );
        expect(screen.getByLabelText('ifBelowMin')).toHaveValue('hide_block');
        fireEvent.change(screen.getByLabelText('ifBelowMin'), { target: { value: 'send_anyway' } });
        rerender(
            <DynamicBlockConfigPanel
                selection={selection}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        expect(screen.getByLabelText('ifBelowMin')).toHaveValue('send_anyway');
        fireEvent.click(screen.getByRole('button', { name: 'save' }));
        await waitFor(() =>
            expect(onSave).toHaveBeenCalledWith(
                expect.objectContaining({
                    ifBelowMinManual: true,
                    config: expect.objectContaining({ ifBelowMin: 'send_anyway' })
                })
            )
        );
    });
});
