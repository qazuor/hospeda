/**
 * HOS-3217: the category cards name listing types in the page language instead of
 * printing the raw enum (`Country house`), reusing the site's existing labels.
 */
import common from '@repo/i18n/locales/es/common.json';
import experience from '@repo/i18n/locales/es/experience.json';
import es from '@repo/i18n/locales/es/public-stats.json';
import venue from '@repo/i18n/locales/es/venue.json';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildStatsTypeNames } from '../../../src/components/stats/public-stats-format';
import { type PublicStatsCopy, StatsScopeView } from '../../../src/components/stats/StatsScopeView';

vi.mock('../../../src/components/stats/PublicStatsDashboard.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const copy = {
    ...es,
    typeNames: buildStatsTypeNames({
        accommodation: common.enums.accommodationType,
        venue: venue.types,
        experience: experience.type
    })
} as unknown as PublicStatsCopy;

const rows = (keys: readonly string[]) => ({
    rows: keys.map((key) => ({ key, value: 10, sharePct: 25 }))
});

function renderScope({
    vertical,
    keys,
    metric
}: {
    vertical: string;
    keys: readonly string[];
    metric: 'topCategories' | 'publishedListingsByType';
}) {
    render(
        <StatsScopeView
            scope={{ [metric]: rows(keys) }}
            vertical={vertical}
            copy={copy}
            locale="es"
            note={null}
            emptyText="-"
        />
    );
    return within(screen.getByTestId(`stats-card-${metric}`));
}

describe('StatsScopeView category labels', () => {
    it.each([
        ['COUNTRY_HOUSE', 'Casa de Campo'],
        ['CABIN', 'Cabaña'],
        ['HOUSE', 'Casa'],
        ['APARTMENT', 'Departamento']
    ])('names the accommodation type %s in Spanish', (key, label) => {
        const card = renderScope({
            vertical: 'accommodation',
            keys: [key],
            metric: 'topCategories'
        });
        expect(card.getByText(label)).toBeInTheDocument();
        expect(card.queryByText(/country house|cabin|apartment/i)).not.toBeInTheDocument();
    });

    it('names venue and experience types through their own vertical', () => {
        const venueCard = renderScope({
            vertical: 'venue',
            keys: ['RESTAURANT'],
            metric: 'publishedListingsByType'
        });
        expect(venueCard.getByText('Restaurante')).toBeInTheDocument();
    });

    it('names an experience type', () => {
        const card = renderScope({
            vertical: 'experience',
            keys: ['KAYAK_RENTAL'],
            metric: 'topCategories'
        });
        expect(card.getByText('Alquiler de kayak')).toBeInTheDocument();
    });

    it('names the verticals of the all scope instead of printing the key', () => {
        const card = renderScope({
            vertical: 'all',
            keys: ['accommodation', 'venue', 'experience'],
            metric: 'publishedListingsByType'
        });
        expect(card.getByText('Alojamientos')).toBeInTheDocument();
        expect(card.getByText('Comer y salir')).toBeInTheDocument();
        expect(card.getByText('Experiencias')).toBeInTheDocument();
    });

    it('degrades to a humanized key for a type nobody translated', () => {
        const card = renderScope({
            vertical: 'accommodation',
            keys: ['TREEHOUSE_X'],
            metric: 'topCategories'
        });
        expect(card.getByText('Treehouse x')).toBeInTheDocument();
    });
});
