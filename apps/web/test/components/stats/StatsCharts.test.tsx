/**
 * @file StatsCharts.test.tsx
 * @description The seasonality bars keep every value and thin out the month
 * labels, which used to run into each other («ago 26sept 26»).
 */

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BarChart } from '../../../src/components/stats/StatsCharts';

const points = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ label: `mes ${i + 1}`, value: i + 1 }));

describe('BarChart labels', () => {
    it('labels every bar when they fit', () => {
        const { container } = render(
            <BarChart
                points={points(6)}
                title="Estacionalidad"
            />
        );
        expect(container.querySelectorAll('text')).toHaveLength(6);
    });

    it('draws every bar and labels one in two over a year', () => {
        const { container } = render(
            <BarChart
                points={points(12)}
                title="Estacionalidad"
            />
        );
        expect(container.querySelectorAll('rect')).toHaveLength(12);
        expect(container.querySelectorAll('text')).toHaveLength(6);
    });
});
