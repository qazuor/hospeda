import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ExperienceDeparturesEditor } from '../../../src/components/experience/ExperienceDeparturesEditor.client';
import {
    experienceDeparturesApi,
    transformExperienceDepartures
} from '../../../src/lib/api/experience-departures';

vi.mock('../../../src/lib/api/experience-departures', async (original) => ({
    ...(await original<typeof import('../../../src/lib/api/experience-departures')>()),
    experienceDeparturesApi: { list: vi.fn(), patch: vi.fn() }
}));

beforeEach(() => vi.resetAllMocks());

it('renders the upsell and offers no create action without an entitlement', async () => {
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: { enabled: false, count: 0, limit: 0, items: [] }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[{ name: 'Catalog tier' }]}
        />
    );
    expect(await screen.findByText(/Catalog tier/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add departure' })).not.toBeInTheDocument();
});

it('shows effective usage and cancels a full departure', async () => {
    const data = {
        enabled: true,
        count: 5,
        limit: 5,
        items: [
            {
                id: 'out',
                startsAt: '2099-01-01T12:00:00Z',
                capacity: null,
                notes: null,
                status: 'FULL' as const
            }
        ]
    };
    vi.mocked(experienceDeparturesApi.list)
        .mockResolvedValueOnce({ ok: true, data })
        .mockResolvedValue({ ok: true, data: { ...data, count: 4, items: [] } });
    vi.mocked(experienceDeparturesApi.patch).mockResolvedValue({ ok: true, data: {} });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[]}
        />
    );
    expect(await screen.findByText('5 of 5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add departure' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel departure' }));
    expect(await screen.findByText('4 of 5')).toBeInTheDocument();
    expect(experienceDeparturesApi.patch).toHaveBeenCalledWith({
        id: 'listing',
        departureId: 'out',
        body: { status: 'CANCELLED' }
    });
});

it('renders only a nonempty public block and marks full departures without a client island', () => {
    const source = readFileSync('src/components/experience/ExperienceDepartures.astro', 'utf8');
    const rows = transformExperienceDepartures({
        items: [{ id: 'out', startsAt: '2099-01-01T12:00:00Z', capacity: 4, status: 'FULL' }]
    });
    expect(rows).toEqual([{ id: 'out', startsAt: '2099-01-01T12:00:00Z', full: true }]);
    expect(source).toContain('items.length > 0');
    expect(source).toContain('data-starts-at={startsAt}');
    expect(source).toContain("document.addEventListener('astro:page-load', hidePastDepartures)");
    expect(source).toContain("full && <span class={styles.badge}>{t('listing.departures.full')}");
    expect(source).not.toContain('client:');
});
