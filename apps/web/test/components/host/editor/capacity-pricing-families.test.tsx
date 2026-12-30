/**
 * @file capacity-pricing-families.test.tsx
 * @description The capacity page of a common listing versus the «Estadía» page of a
 * complex or hotel (HOS-55, U7.4), asserted on the body of the real PATCH request.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CapacityPricingForm } from '@/components/host/editor/forms/CapacityPricingForm.client';
import type { AccommodationEditData } from '@/lib/api/types';

vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));

const fetchMock = vi.fn();

const SINGLE = {
    id: 'acc-1',
    publicationStatus: 'DRAFT',
    description: 'Una casa.',
    maxGuests: 4,
    bedrooms: 2,
    bathrooms: 1,
    policies: { minNights: 1, paymentMethods: ['cash'] },
    basePrice: 15000,
    currency: 'ARS'
} as unknown as AccommodationEditData;

function renderForm(initialData: AccommodationEditData) {
    return render(
        <CapacityPricingForm
            locale="es"
            accommodationId="acc-1"
            initialData={initialData}
            hasMainImage={true}
            trialDays={14}
        />
    );
}

/** The parsed body of the first PATCH that reached `fetch`. */
async function patchBody(): Promise<unknown> {
    await waitFor(() =>
        expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true)
    );
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
    return JSON.parse(String(call?.[1]?.body));
}

async function typeInto(label: RegExp, value: string) {
    const user = userEvent.setup({ delay: null });
    const field = screen.getByLabelText(label) as HTMLInputElement;
    await user.clear(field);
    await user.type(field, value);
    fireEvent.submit(field.closest('form') as HTMLFormElement);
}

beforeEach(() => {
    fetchMock.mockImplementation(async () => Response.json({ success: true, data: {} }));
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('common listing (SINGLE) regression', () => {
    it('keeps every field of the page', () => {
        const { container } = renderForm(SINGLE);

        const names = [...container.querySelectorAll('input, select')].map((field) => field.id);
        expect(names).toEqual([
            'acc-maxGuests',
            'acc-bedrooms',
            'acc-bathrooms',
            'acc-policies-minNights',
            'acc-policies-maxNights',
            'acc-basePrice'
        ]);
        expect([...container.querySelectorAll('h2, h3')].map((h) => h.textContent)).toEqual([
            'Capacidad',
            'Precio'
        ]);
    });

    it('keeps the PATCH body of a price and capacity edit', async () => {
        renderForm(SINGLE);
        const user = userEvent.setup({ delay: null });
        const guests = screen.getByLabelText(/huéspedes/i);
        await user.clear(guests);
        await user.type(guests, '6');
        await typeInto(/precio por noche/i, '30000');

        expect(await patchBody()).toEqual({ maxGuests: 6, basePrice: 30000 });
    });
});
