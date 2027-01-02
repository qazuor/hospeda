/**
 * @file ChangeListingKind.download.test.tsx
 * @description HOS-55 U7.3: the form of "change what I chose" is downloaded only
 * when asked for, and a failed download can be retried.
 */

import { ACCOMMODATION_FAMILIES_FLAG_KEY } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChangeListingKind } from '../../../../src/components/host/editor/ChangeListingKind.client';

const mocks = vi.hoisted(() => ({ getMine: vi.fn(), load: vi.fn() }));

vi.mock('../../../../src/lib/api/endpoints-feature-flags', () => ({
    featureFlagsApi: { getMine: mocks.getMine }
}));
vi.mock('../../../../src/components/host/editor/load-change-listing-kind-form', () => ({
    loadChangeListingKindForm: mocks.load
}));

const loaded = () => Promise.resolve({ default: () => <p>the form</p> });
const openButton = () => screen.findByRole('button', { name: 'Cambiar lo que elegí' });

function renderKind() {
    return render(
        <ChangeListingKind
            locale="es"
            accommodationId="22222222-2222-4222-8222-222222222222"
            family="COMPLEX"
            unitNoun="CABIN"
            type="CABIN"
            publicationStatus="DRAFT"
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getMine.mockResolvedValue({
        ok: true,
        data: { [ACCOMMODATION_FAMILIES_FLAG_KEY]: true }
    });
    mocks.load.mockImplementation(loaded);
});

describe('ChangeListingKind: the download of the form', () => {
    it('downloads nothing until the owner asks', async () => {
        renderKind();
        const button = await openButton();
        expect(mocks.load).not.toHaveBeenCalled();

        await userEvent.setup({ delay: null }).click(button);

        expect(await screen.findByText('the form')).toBeInTheDocument();
        expect(mocks.load).toHaveBeenCalledTimes(1);
    });

    it('says the form could not be opened and downloads it again on retry', async () => {
        mocks.load.mockImplementationOnce(() => Promise.reject(new Error('chunk')));
        const user = userEvent.setup({ delay: null });
        renderKind();

        await user.click(await openButton());

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'No pudimos abrir el formulario.'
        );
        const retry = screen.getByRole('button', { name: 'Probar de nuevo' });
        expect(retry).toHaveFocus();
        await user.click(retry);

        expect(await screen.findByText('the form')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('goes back to the button when the owner gives up', async () => {
        mocks.load.mockImplementation(() => Promise.reject(new Error('chunk')));
        const user = userEvent.setup({ delay: null });
        renderKind();
        await user.click(await openButton());

        await user.click(await screen.findByRole('button', { name: 'Cancelar' }));

        expect(await openButton()).toHaveFocus();
    });
});
