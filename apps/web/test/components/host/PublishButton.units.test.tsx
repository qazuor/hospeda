/** The publish button and the "ready" dialog of a complex (HOS-55), over the real requests. */

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublishReadyDialog } from '@/components/host/editor/PublishReadyDialog.client';
import { PublishButton } from '@/components/host/PublishButton.client';
import type { UnitListing } from '@/lib/publish/unit-publish-selection';
import {
    fail,
    id,
    LIST,
    LISTING,
    listed,
    ok,
    startApi,
    unit
} from './editor/units/unit-rows-fixture';

const PUBLISH = 'POST /publish';
const COMPLEX: UnitListing = {
    family: 'COMPLEX',
    words: { noun: 'cabaña', nouns: 'cabañas', gender: 'feminine' },
    publicationStatus: 'DRAFT'
};
const reload = vi.fn();
let api: ReturnType<typeof startApi>;

function renderButton(unitListing?: UnitListing) {
    render(
        <PublishButton
            listingId={LISTING}
            vertical="accommodation"
            locale="es"
            label="Publicar"
            confirmTitle="¿Publicar esta ficha?"
            confirmNote="Va a aparecer en el sitio."
            confirmYes="Sí, publicar"
            confirmNo="Cancelar"
            errorText="No se pudo publicar."
            subscriptionRequiredMessage="x"
            subscriptionRequiredCta="Ver planes"
            missingRequirementsMessage="Falta {{fields}}"
            missingRequirementsCta="Completar"
            affordance={{ kind: 'covered', canPublish: true, startsTrial: false, trialDays: null }}
            checkFailedText="x"
            confirmTrialNote="Arranca tu prueba."
            choosePlanLabel="Elegir plan"
            unitListing={unitListing}
        />
    );
}

beforeEach(() => {
    api = startApi();
    reload.mockReset();
    vi.stubGlobal('location', { ...window.location, href: '', reload });
    api.answers[LIST] = listed([unit(1, { status: 'DRAFT' }), unit(2, { status: 'DRAFT' })]);
    api.answers[PUBLISH] = ok({ id: LISTING });
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('PublishButton', () => {
    it('publishes a common listing without a body and without reading units', async () => {
        renderButton();
        await userEvent.click(screen.getByRole('button', { name: 'Publicar' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Sí, publicar' }));
        await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toEqual([null]);
        expect(api.sent(LIST)).toEqual([]);
    });

    it('shows the units of a complex, and publishes the marked ones', async () => {
        renderButton(COMPLEX);
        await userEvent.click(screen.getByRole('button', { name: 'Publicar' }));
        await userEvent.click(await screen.findByRole('checkbox', { name: 'Coral 1' }));
        await userEvent.click(screen.getByRole('button', { name: 'Sí, publicar' }));
        await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toEqual([{ unitIds: [id(12)] }]);
    });

    it('gives the focus back to the button when the dialog closes', async () => {
        renderButton(COMPLEX);
        await userEvent.click(screen.getByRole('button', { name: 'Publicar' }));
        await screen.findByRole('checkbox', { name: 'Coral 1' });
        await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Publicar' })).toHaveFocus());
        expect(api.sent(PUBLISH)).toEqual([]);
    });

    it('tells the repeated address as always, with the exception to ask for', async () => {
        api.answers[PUBLISH] = fail(409, 'ALREADY_EXISTS', undefined, 'DUPLICATE_LOCATION');
        renderButton(COMPLEX);
        await userEvent.click(screen.getByRole('button', { name: 'Publicar' }));
        await screen.findByRole('checkbox', { name: 'Coral 1' });
        await userEvent.click(screen.getByRole('button', { name: 'Sí, publicar' }));
        expect(await screen.findByTestId('publish-location-exception-open')).toBeVisible();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('PublishReadyDialog', () => {
    it('lets choose the units of a complex too', async () => {
        render(
            <PublishReadyDialog
                isOpen
                onClose={() => {}}
                locale="es"
                accommodationId={LISTING}
                startsTrial={false}
                trialDays={0}
                unitListing={COMPLEX}
            />
        );
        await screen.findByRole('checkbox', { name: 'Coral 1' });
        await userEvent.click(screen.getByRole('button', { name: 'Publicar ahora' }));
        await waitFor(() => expect(window.location.href).toContain('/mi-cuenta/propiedades'));
        expect(api.sent(PUBLISH)).toEqual([{ unitIds: [id(11), id(12)] }]);
    });
});
