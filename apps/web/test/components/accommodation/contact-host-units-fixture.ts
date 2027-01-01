/** What the tests of the contact panel of a complex share (HOS-55). */

import { act, fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { createTranslations } from '@/lib/i18n';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';
import type { RequestableUnits } from '@/lib/units/requested-units-draft';

const { t } = createTranslations('es');
export const CORAL = '11111111-1111-4111-8111-111111111111';
export const DORM = '33333333-3333-4333-8333-333333333333';
export const TWO_CORAL = [{ groupId: CORAL, count: 2 }];
export const CORAL_TEXT = '2 cabañas "Cabaña Coral"';

export const units: RequestableUnits = {
    noun: { singular: 'cabaña', plural: 'cabañas' },
    groups: [
        { id: CORAL, name: 'Cabaña Coral', saleMode: 'UNIT' },
        { id: DORM, name: 'Dormi mixto', saleMode: 'BED' }
    ]
};

export const respond = (status: number, body: unknown) =>
    vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

export function openWith(requested?: {
    readonly guests?: number;
    readonly checkIn?: string;
    readonly checkOut?: string;
    readonly items: readonly { readonly groupId: string; readonly count: number }[];
}) {
    act(() =>
        openListingContactPanel({
            origin: 'summary',
            focus: 'form',
            ...(requested ? { units: { ...requested, items: [...requested.items] } } : {})
        })
    );
    return within(screen.getByRole('dialog'));
}

export type Panel = ReturnType<typeof within>;
export const choiceOf = (panel: Panel) =>
    panel.getByRole<HTMLSelectElement>('combobox', { name: '¿Por cuál consultás?' });
export const chosenText = (panel: Panel) => choiceOf(panel).selectedOptions[0]?.textContent;
export const messageOf = (panel: Panel) => panel.getByRole('textbox', { name: /^Mensaje/ });
export const guestsOf = (panel: Panel) => panel.getByLabelText(/^Huéspedes/);
export const setGuests = (panel: Panel, value: string) =>
    fireEvent.input(guestsOf(panel), { target: { value } });
export const write = (panel: Panel, value: string) =>
    fireEvent.change(messageOf(panel), { target: { value } });
export const choose = (panel: Panel, value: string) =>
    fireEvent.change(choiceOf(panel), { target: { value } });

export async function send(panel: Panel, fetchMock: ReturnType<typeof respond>) {
    vi.stubGlobal('fetch', fetchMock);
    if (panel.queryByRole('textbox', { name: /^Email/ })) {
        fireEvent.change(panel.getByRole('textbox', { name: /^Nombre/ }), {
            target: { value: 'Ana' }
        });
        fireEvent.change(panel.getByRole('textbox', { name: /^Email/ }), {
            target: { value: 'ana@example.test' }
        });
    }
    await act(async () =>
        fireEvent.click(panel.getByRole('button', { name: t('conversations.form.submit') }))
    );
    const body = fetchMock.mock.calls.at(-1)?.[1]?.body;
    return body ? JSON.parse(body) : undefined;
}
