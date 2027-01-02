/**
 * HOS-4277 (AC-F4-1.1): the quality scores of accommodations, posts and events follow what is
 * typed in the form, and only the accommodation one looks at the plan for the video signal.
 */
import { fireEvent, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AccommodationQualityScore } from '@/features/accommodations/components/AccommodationQualityScore';
import { EventQualityScore } from '@/features/events/components/EventQualityScore';
import { PostQualityScore } from '@/features/posts/components/PostQualityScore';
import { renderQualityScore } from '../../helpers/render-quality-score';

const { has } = vi.hoisted(() => ({ has: vi.fn(() => true) }));
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has, isLoading: false })
}));

// The real texts: a parameter that is not filled in only shows there.
vi.unmock('@/hooks/use-translations');

const score = () =>
    Number.parseInt(screen.getByTestId('quality-score-trigger').textContent ?? '', 10);

beforeEach(() => has.mockClear());

const widgets: readonly (readonly [string, ComponentType, boolean])[] = [
    ['accommodation', AccommodationQualityScore, true],
    ['post', PostQualityScore, false],
    ['event', EventQualityScore, false]
];

it.each(widgets)('the %s score follows the summary', (_name, Score, asksPlan) => {
    renderQualityScore({ score: <Score /> });
    const before = score();
    const summary = screen.getByLabelText('summary');

    fireEvent.change(summary, { target: { value: 'A summary of the entity' } });
    expect(score()).toBeGreaterThan(before);

    fireEvent.change(summary, { target: { value: '' } });
    expect(score()).toBe(before);
    expect(has.mock.calls.length > 0).toBe(asksPlan);
});

it.each(widgets)('the %s score says how many photos it asks for (HOS-4624)', (_name, Score) => {
    renderQualityScore({ score: <Score /> });
    fireEvent.click(screen.getByTestId('quality-score-trigger'));
    expect(screen.getByText(/Al menos \d+ fotos en la galería/)).toBeInTheDocument();
});
