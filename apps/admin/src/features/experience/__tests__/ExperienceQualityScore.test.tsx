import { useForm } from '@tanstack/react-form';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { computeScore } from '@/components/quality-score';
import { ExperienceQualityScore } from '../components/ExperienceQualityScore';
import { experienceSignals } from '../config/score-signals';

vi.mock('@/components/entity-form/context/EntityFormContext', () => ({
    useEntityFormContext: () => ({
        form: useForm({ defaultValues: { durationMinutes: 90, meetingPoint: 'Pier gate' } })
    })
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));

const complete = {
    description: 'A guided kayak tour. '.repeat(10),
    summary: 'Kayak tour',
    type: 'ADVENTURE',
    priceFrom: 0,
    priceUnit: 'PER_PERSON',
    meetingPoint: 'Pier gate',
    durationMinutes: 90
};

describe('ExperienceQualityScore', () => {
    it('shows the score and identifies a missing practical detail in the popover', async () => {
        render(<ExperienceQualityScore />);

        const trigger = screen.getByTestId('quality-score-trigger');
        expect(trigger).toHaveTextContent('35');
        fireEvent.click(trigger);

        expect(
            await screen.findByText('admin-pages.experienceQualityScore.duration')
        ).toBeVisible();
        expect(screen.getByText('admin-pages.experienceQualityScore.price')).toBeVisible();
    });

    it('gives full credit to explicit free or on-request pricing', () => {
        expect(computeScore(experienceSignals, complete).score).toBe(100);
        expect(
            computeScore(experienceSignals, {
                ...complete,
                priceFrom: null,
                priceUnit: null,
                isPriceOnRequest: true
            }).score
        ).toBe(100);
    });

    it('does not credit missing logistics or a numeric price without its unit', () => {
        const result = computeScore(experienceSignals, {
            ...complete,
            priceUnit: null,
            meetingPoint: '  ',
            durationMinutes: 0
        });

        expect(result.score).toBe(45);
        expect(result.pending.map(({ id }) => id)).toEqual(['price', 'meeting-point', 'duration']);
    });
});
