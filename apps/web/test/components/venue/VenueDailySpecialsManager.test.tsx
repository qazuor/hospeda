/**
 * @file VenueDailySpecialsManager.test.tsx
 * @description The venue menú del día panel (HOS-1041).
 *
 * Four things are asserted, and each is a decision that would otherwise stay
 * invisible until an owner complained:
 *
 * 1. **The panel loads its own specials.** It is not fed by the SSR listing
 *    payload, so a broken `GET` shows an empty editor and the owner's next save
 *    silently deletes what they had — the write is whole-document.
 * 2. **The save sends the window, and sends prices in CENTAVOS.** The owner
 *    types pesos and the column stores centavos (HOS-809, the bug this repeats
 *    the fix for), and a payload that dropped the dates would store a special
 *    that can never be published. The assertion is on the BODY, not on "some
 *    call happened".
 * 3. **A new row defaults to TODAY ONLY.** That default is what makes the safe
 *    choice the zero-effort one: an owner who ignores the dates publishes for
 *    today and nothing is left behind tomorrow. A default of "today onwards
 *    forever" would reintroduce the rotting field the feature exists to remove.
 * 4. **A 403 is an upsell, not an error.** The menú del día is a
 *    `venue-pro` capability and this page carries no entitlement
 *    information, so the API is what decides.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueDailySpecialsManager } from '../../../src/components/venue/VenueDailySpecialsManager.client';

vi.mock('../../../src/components/venue/VenueDailySpecialsManager.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, string>) =>
            (fallback ?? key).replace(
                /\{\{(\w+)\}\}/g,
                (_match: string, name: string) => params?.[name] ?? `{{${name}}}`
            )
    })
}));

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: {
        get: vi.fn(),
        getProtected: vi.fn(),
        put: vi.fn()
    }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);

const LISTING_ID = '22222222-2222-4222-8222-222222222222';

/** One special priced at ARS 18.500 (1 850 000 centavos), valid for one day. */
const LOADED = {
    ok: true as const,
    data: {
        specials: [
            {
                title: 'Milanesa a la napolitana',
                description: 'Con puré',
                priceCents: 1_850_000,
                validFrom: '2026-09-03',
                validUntil: '2026-09-03'
            }
        ]
    }
};

/** Today, in the same shape the component derives it. */
function todayIso(): string {
    const now = new Date();
    return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, '0')}-${`${now.getDate()}`.padStart(2, '0')}`;
}

/**
 * Clicks "add" once the initial load has settled. The button stays disabled
 * until then, and a click on a disabled button is silently ignored.
 */
async function clickAddSpecial(): Promise<void> {
    const button = screen.getByRole('button', { name: /Agregar plato del día/ });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
}

beforeEach(() => {
    vi.clearAllMocks();
    // Defaults set per test rather than here: a default declared in the wrong
    // place still turns a suite green through mock leakage.
});

/**
 * Saves through the editor save bar (HOS-2487). The bar only shows on a dirty
 * draft, so the title gets a trailing space first: the payload trims it, so
 * the body sent is the loaded entry unchanged.
 */
function dirtyAndSave(): void {
    const title = screen.getByDisplayValue('Milanesa a la napolitana');
    fireEvent.change(title, { target: { value: 'Milanesa a la napolitana ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
}

describe('VenueDailySpecialsManager', () => {
    it('renders one help-linked Section', async () => {
        mockGet.mockResolvedValue(LOADED);
        const { container } = render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');
        expect(container.querySelectorAll('[data-kit-section]')).toHaveLength(1);
        expect(container.querySelector('[data-kit-section]')).toHaveAttribute(
            'data-help',
            'section:venue.menu-del-dia'
        );
        const section = container.querySelector('[data-kit-section]');
        expect(section).not.toHaveClass('panel');
        const stack = section?.querySelector(':scope > div > .panel');
        expect(stack).toContainElement(container.querySelector('p.intro'));
        expect(stack).toContainElement(screen.getByDisplayValue('Milanesa a la napolitana'));
    });

    it('loads its own specials rather than waiting to be handed them', async () => {
        // Arrange
        mockGet.mockResolvedValue(LOADED);

        // Act
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );

        // Assert
        await waitFor(() => {
            expect(mockGet).toHaveBeenCalledWith({
                path: `/api/v1/protected/venues/${LISTING_ID}/daily-specials`
            });
        });
        expect(await screen.findByDisplayValue('Milanesa a la napolitana')).toBeTruthy();
        // The window round-trips into the form, not just the title.
        expect(screen.getAllByDisplayValue('2026-09-03')).toHaveLength(2);
        // Pesos in the input, centavos in the column.
        expect(screen.getByDisplayValue('18500')).toBeTruthy();
    });

    it('saves the window and sends the price in centavos, not pesos', async () => {
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        mockPut.mockResolvedValue(LOADED);
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');

        // Act
        dirtyAndSave();

        // Assert — on the BODY. "A PUT happened" would pass with an empty
        // payload, which is exactly the shape that deletes the owner's specials.
        await waitFor(() => expect(mockPut).toHaveBeenCalled());
        const body = mockPut.mock.calls[0]?.[0]?.body as {
            specials: Array<Record<string, unknown>>;
        };
        expect(body.specials).toHaveLength(1);
        expect(body.specials[0]).toMatchObject({
            title: 'Milanesa a la napolitana',
            description: 'Con puré',
            priceCents: 1_850_000,
            validFrom: '2026-09-03',
            validUntil: '2026-09-03'
        });
    });

    it('defaults a NEW special to today only, both bounds on the same day', async () => {
        // The default is the feature's safety net: a special nobody dated still
        // expires. "From today, forever" would be the rotting field again.
        // Arrange
        mockGet.mockResolvedValue({ ok: true as const, data: { specials: [] } });
        mockPut.mockResolvedValue({ ok: true as const, data: { specials: [] } });
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await waitFor(() => expect(mockGet).toHaveBeenCalled());

        // Act
        await clickAddSpecial();

        // Assert
        const today = todayIso();
        const dateInputs = screen.getAllByDisplayValue(today);
        expect(dateInputs).toHaveLength(2);
    });

    it('drops an untitled row instead of failing the whole save', async () => {
        // An empty row is what an owner leaves after clicking "add" and changing
        // their mind. Rejecting the save over it would lose the rows they did
        // fill in.
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        mockPut.mockResolvedValue(LOADED);
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');

        // Act
        await clickAddSpecial();
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        // Assert
        await waitFor(() => expect(mockPut).toHaveBeenCalled());
        const body = mockPut.mock.calls[0]?.[0]?.body as { specials: unknown[] };
        expect(body.specials).toHaveLength(1);
    });

    it('shows a 403 as the plan upsell it is, not as a generic failure', async () => {
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        mockPut.mockResolvedValue({
            ok: false as const,
            error: { status: 403, message: 'forbidden' }
        });
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');

        // Act
        dirtyAndSave();

        // Assert — no plan name was passed, so the neutral variant must show.
        expect(
            await screen.findByText('El menú del día está disponible en un plan pago.')
        ).toBeTruthy();
        // And NOT the generic error, which is the whole distinction.
        expect(screen.queryByText('No se pudo guardar el menú del día.')).toBeNull();
    });

    it('names the catalog plan in the proactive locked upsell', async () => {
        // AC:G:10. The page resolves the cheapest catalog plan that unlocks the
        // section and passes its localized name down; the panel must render it.
        // Arrange
        mockGet.mockResolvedValue(LOADED);

        // Act
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
                sectionState="locked"
                upsellPlanName="Plan X"
            />
        );

        // Assert
        const notice = await screen.findByTestId('venue-section-locked-notice');
        expect(notice).toHaveTextContent('Plan X');
        expect(notice).not.toHaveTextContent('{{plan}}');
        expect(notice).not.toHaveTextContent('Profesional');
    });

    it('uses the neutral variant when the catalog yields no plan', async () => {
        // AC:G:11. A failed catalog read and a vertical with no sellable plan
        // both arrive as `null`; neither may name a plan or leak the placeholder.
        // Arrange
        mockGet.mockResolvedValue(LOADED);

        // Act
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
                sectionState="locked"
                upsellPlanName={null}
            />
        );

        // Assert
        const notice = await screen.findByTestId('venue-section-locked-notice');
        expect(notice).toHaveTextContent('El menú del día está disponible en un plan pago.');
        expect(notice).not.toHaveTextContent('{{plan}}');
        expect(notice).not.toHaveTextContent('Profesional');
    });

    it('names the catalog plan in the runtime 403 upsell', async () => {
        // AC:G:10 with the section `available` on load: the upsell still has to
        // name the plan when the API refuses the save at runtime.
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        mockPut.mockResolvedValue({
            ok: false as const,
            error: { status: 403, message: 'forbidden' }
        });
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
                upsellPlanName="Plan X"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');

        // Act
        dirtyAndSave();

        // Assert
        expect(
            await screen.findByText('El menú del día está disponible desde el plan Plan X.')
        ).toBeTruthy();
        expect(screen.queryByText(/\{\{plan\}\}/)).toBeNull();
    });

    it('shows the generic error for a non-403 failure', async () => {
        // The other side of the branch above. Without it, a component that
        // showed the upsell for EVERY failure would pass the 403 test.
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        mockPut.mockResolvedValue({
            ok: false as const,
            error: { status: 500, message: 'boom' }
        });
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');

        // Act
        dirtyAndSave();

        // Assert
        expect(await screen.findByText('No se pudo guardar el menú del día.')).toBeTruthy();
    });

    it('saves through the save bar only, and asks before removing an entry (HOS-2487/HOS-2429)', async () => {
        // Arrange
        mockGet.mockResolvedValue(LOADED);
        render(
            <VenueDailySpecialsManager
                listingId={LISTING_ID}
                locale="es"
            />
        );
        await screen.findByDisplayValue('Milanesa a la napolitana');
        expect(screen.queryByRole('button', { name: 'Guardar menú del día' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();

        // Act: cancel the removal
        fireEvent.click(screen.getByRole('button', { name: 'Quitar Milanesa a la napolitana' }));
        const dialog = await screen.findByRole('alertdialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

        // Assert
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(screen.getByDisplayValue('Milanesa a la napolitana')).toBeTruthy();

        // Act: confirm, then discard
        fireEvent.click(screen.getByRole('button', { name: 'Quitar Milanesa a la napolitana' }));
        fireEvent.click(
            within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Quitar' })
        );
        await waitFor(() =>
            expect(screen.queryByDisplayValue('Milanesa a la napolitana')).toBeNull()
        );
        fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));

        // Assert
        expect(screen.getByDisplayValue('Milanesa a la napolitana')).toBeTruthy();
        expect(mockPut).not.toHaveBeenCalled();
    });
});
