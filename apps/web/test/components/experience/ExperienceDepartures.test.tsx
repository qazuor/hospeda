import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ExperienceDeparturesEditor } from '../../../src/components/experience/ExperienceDeparturesEditor.client';
import {
    experienceDeparturesApi,
    transformExperienceDepartures
} from '../../../src/lib/api/experience-departures';
import { experienceGuidesApi } from '../../../src/lib/api/experience-guides';

vi.mock('../../../src/lib/api/experience-departures', async (original) => ({
    ...(await original<typeof import('../../../src/lib/api/experience-departures')>()),
    experienceDeparturesApi: { list: vi.fn(), create: vi.fn(), patch: vi.fn(), remove: vi.fn() }
}));
vi.mock('../../../src/lib/api/experience-guides', () => ({
    experienceGuidesApi: { list: vi.fn().mockResolvedValue({ ok: true, data: { items: [] } }) }
}));
const offersMock = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { offers: offersMock }
}));

const DEPARTURE_OFFER = {
    productId: '11111111-1111-4111-8111-111111111111',
    addonVersionId: '22222222-2222-4222-8222-222222222222',
    slug: 'fixture-departure-pack',
    name: 'Departure Pack',
    description: null,
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 300000,
    currency: 'ARS',
    compatibleVerticals: ['experience'],
    grantedKeys: ['max_experience_departures'],
    scopeType: 'VERTICAL_SUBSCRIPTION',
    validity: 'WHILE_SUBSCRIPTION_ALIVE',
    validityDays: null,
    freeUnderGrantVerticals: []
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(experienceGuidesApi.list).mockResolvedValue({ ok: true, data: { items: [] } });
    offersMock.mockResolvedValue({ ok: true, data: { items: [] } });
});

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

it('shows effective usage, a catalog buy panel at the cap, and cancels a full departure', async () => {
    // Arrange
    offersMock.mockResolvedValue({ ok: true, data: { items: [DEPARTURE_OFFER] } });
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
    const addon = await screen.findByRole('link', { name: /Departure Pack/ });
    expect(addon).toHaveAttribute(
        'href',
        '/en/mi-cuenta/complementos/?product=fixture-departure-pack#addons-experience'
    );
    expect(screen.getByRole('link', { name: 'View my subscription' })).toBeInTheDocument();

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Cancel departure' }));

    // Assert
    expect(await screen.findByText('4 of 5')).toBeInTheDocument();
    expect(experienceDeparturesApi.patch).toHaveBeenCalledWith({
        id: 'listing',
        departureId: 'out',
        body: { status: 'CANCELLED' }
    });
});

it('shows the catalog add-on and secondary plan action after a create limit error', async () => {
    // Arrange
    offersMock.mockResolvedValue({ ok: true, data: { items: [DEPARTURE_OFFER] } });
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: { enabled: true, count: 1, limit: 5, items: [] }
    });
    vi.mocked(experienceDeparturesApi.create).mockResolvedValue({
        ok: false,
        error: {
            status: 403,
            code: 'LIMIT_REACHED',
            message: 'raw',
            details: { limitKey: 'max_experience_departures', currentCount: 5, maxAllowed: 5 }
        }
    });
    const { container } = render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[]}
        />
    );

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Add departure' }));
    fireEvent.change(container.querySelector('input[name="startsAt"]') as HTMLInputElement, {
        target: { value: '2099-01-01T12:00' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save departure' }));

    // Assert
    expect(await screen.findByRole('link', { name: /Departure Pack/ })).toHaveAttribute(
        'href',
        '/en/mi-cuenta/complementos/?product=fixture-departure-pack#addons-experience'
    );
    expect(screen.getByRole('link', { name: 'View my subscription' })).toBeInTheDocument();
});

it('shows a past departure as completed, without the cancel action', async () => {
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: {
            enabled: true,
            count: 0,
            limit: null,
            items: [
                {
                    id: 'past',
                    startsAt: '2020-01-01T12:00:00Z',
                    capacity: null,
                    notes: null,
                    status: 'SCHEDULED' as const
                }
            ]
        }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[]}
        />
    );

    expect(await screen.findByText('Completed')).toBeInTheDocument();
    expect(screen.getByText('0 departures · no limit')).toBeInTheDocument();
    expect(screen.queryByText('Scheduled')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel departure' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete departure' })).toBeInTheDocument();
});

it('builds the departure form from kit fields with associated labels', async () => {
    // Arrange
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: { enabled: true, count: 0, limit: 5, items: [] }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[]}
        />
    );

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Add departure' }));

    // Assert: the ids come from the kit `Field`; layout itself is not provable here.
    for (const name of ['startsAt', 'capacity', 'status', 'notes']) {
        const control = document.getElementById(`departure-${name}`);
        expect(control).toHaveAttribute('name', name);
        expect(document.querySelector(`label[for="departure-${name}"]`)).not.toBeNull();
    }
    expect(document.getElementById('departure-startsAt')).toBeRequired();
    expect(document.getElementById('departure-capacity')).not.toBeRequired();
    expect(document.getElementById('departure-notes')).toHaveAttribute('maxlength', '300');
});

const publicSource = () =>
    readFileSync('src/components/experience/ExperienceDepartures.astro', 'utf8');

it('shows the public block with departures or a season, with seats, guide and full tag', () => {
    const source = publicSource();
    const rows = transformExperienceDepartures({
        items: [{ id: 'out', startsAt: '2099-01-01T12:00:00Z', capacity: 4, status: 'FULL' }]
    });
    expect(rows[0]).toMatchObject({ id: 'out', full: true });
    expect(source).toContain('(items.length > 0 || season) &&');
    expect(source).toContain('data-starts-at={startsAt}');
    expect(source).toContain("document.addEventListener('astro:page-load', refresh)");
    expect(source).toContain("full && <span class={styles.badge}>{t('listing.departures.full')}");
    expect(source).toContain("tPlural('listing.departures.remaining', remaining)");
    expect(source).toContain("t('listing.departures.guide.publicLine'");
    expect(source).toContain('data-departures-soldout hidden={!soldOut}');
});

it('offers «Pedir lugar» when bookable and «Consultar» otherwise, never on a full one', () => {
    const source = publicSource();
    expect(source).toContain('{bookable && !full && <a');
    expect(source).toContain('{!bookable && !full && panelId && <a');
    expect(source).not.toContain('data-contact-channel');
    const page = readFileSync('src/pages/[lang]/experiencias/[slug].astro', 'utf8');
    expect(page).toMatch(
        /<PreviewInert>\s*<ExperienceDepartures\s[^>]*panelId=\{hasContactAction \? panelId : null\}/
    );
});

it('keeps only repeat, edit and delete on a past departure in the owner editor', async () => {
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: {
            enabled: true,
            count: 0,
            limit: null,
            items: [
                {
                    id: 'past',
                    startsAt: '2020-01-01T12:00:00Z',
                    capacity: 8,
                    notes: 'Traer abrigo',
                    status: 'SCHEDULED' as const,
                    confirmed: 3,
                    pending: 0
                }
            ]
        }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="en"
            plans={[]}
        />
    );

    // P-076: capacity and notes are listed.
    expect(await screen.findByText('3 / 8 confirmed')).toBeInTheDocument();
    expect(screen.getByText('Traer abrigo')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel departure' })).not.toBeInTheDocument();
    // Repeating a past departure is allowed; the range counts from today.
    fireEvent.click(screen.getByRole('button', { name: 'Repeat weekly' }));
    const until = document.querySelector<HTMLInputElement>('input[name="until"]');
    const today = new Date().toISOString().slice(0, 10);
    expect((until?.min ?? '') >= today).toBe(true);
    expect((until?.max ?? '') > (until?.min ?? '')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Edit departure' }));
    expect(document.getElementById('departure-startsAt')).toBeDisabled();
    expect(document.getElementById('departure-capacity')).toBeDisabled();
    expect(document.getElementById('departure-notes')).not.toBeDisabled();
});

it('links to the guide team even without the departures entitlement', async () => {
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: { enabled: false, count: 0, limit: 0, items: [] }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="es"
            plans={[]}
        />
    );

    expect(await screen.findByRole('link', { name: 'Administrar guías' })).toHaveAttribute(
        'href',
        '/es/mi-cuenta/comercio/guias/'
    );
});

it('closes the edit form after a 409, so it never keeps the old row', async () => {
    vi.mocked(experienceDeparturesApi.list).mockReturnValue(new Promise(() => {}));
    vi.mocked(experienceDeparturesApi.list).mockResolvedValueOnce({
        ok: true,
        data: {
            enabled: true,
            count: 1,
            limit: null,
            items: [
                {
                    id: 'next',
                    startsAt: '2099-01-01T12:00:00Z',
                    capacity: 8,
                    notes: null,
                    status: 'SCHEDULED' as const,
                    confirmed: 0,
                    pending: 0
                }
            ]
        }
    });
    vi.mocked(experienceDeparturesApi.patch).mockResolvedValue({
        ok: false,
        error: { status: 409, message: 'raw', reason: 'DEPARTURE_STARTED' }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="es"
            plans={[]}
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Editar salida' }));
    const notes = document.getElementById('departure-notes') as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Otra nota' } });

    fireEvent.submit(notes.closest('form') as HTMLFormElement);

    // The form closes at once, while the reload is still in flight.
    await waitFor(() => expect(experienceDeparturesApi.list).toHaveBeenCalledTimes(2));
    expect(document.getElementById('departure-notes')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Esa salida ya pasó');
});

it('names the date and time of the departure in the delete dialog (P-265)', async () => {
    // Arrange
    vi.mocked(experienceDeparturesApi.list).mockResolvedValue({
        ok: true,
        data: {
            enabled: true,
            count: 1,
            limit: null,
            items: [
                {
                    id: 'out',
                    startsAt: '2099-03-14T18:30:00Z',
                    capacity: null,
                    notes: null,
                    status: 'SCHEDULED' as const,
                    guideId: null,
                    confirmed: 0,
                    pending: 0
                }
            ]
        }
    });
    render(
        <ExperienceDeparturesEditor
            id="listing"
            locale="es"
            plans={[]}
        />
    );

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar salida' }));

    // Assert
    expect(await screen.findByText(/Eliminar la salida del 14 mar 2099, 15:30/)).toBeTruthy();
});
