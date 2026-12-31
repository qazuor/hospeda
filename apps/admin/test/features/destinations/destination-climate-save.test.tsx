/**
 * A destination without climate data can be saved from the panel (HOS-4607). It drives the real
 * edit page with the real climate section and the real update schema.
 */
import { DestinationUpdateInputSchema, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));

vi.unmock('@repo/i18n');
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/env', () => ({ env: { VITE_DEBUG_LAZY_SECTIONS: false } }));

import type { EntityFormContextValue } from '@/components/entity-form/context/EntityFormContext';
import { EntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { ENTITY_EDIT_FORM_ID } from '@/components/entity-header/EntityPageHeader';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { createClimateConsolidatedSection } from '@/features/destinations/config/sections';

const MISSING_SEASON = 'Elegí la mejor estación, o borrá los demás datos del clima';
const SUMMARY = 'Un resumen nuevo del destino, con el largo que pide el formulario.';

const stored = {
    bestSeason: 'spring',
    bestMonths: { from: 'sep', to: 'nov' },
    seasons: { spring: { avgTempMinC: 12, avgTempMaxC: 24, rainfallMm: 90 } }
};

let write: EntityFormContextValue['setFieldValue'];

/** Hands the test the write that every input of the form calls. */
function FormHandle() {
    write = (React.useContext(EntityFormContext) as EntityFormContextValue).setFieldValue;
    return null;
}

const summarySection: SectionConfig = {
    id: 'basic-info',
    title: 'Basic',
    layout: LayoutTypeEnum.GRID,
    fields: [{ id: 'summary', type: FieldTypeEnum.TEXT, label: 'Resumen' }],
    customRender: () => <FormHandle />
};

function renderPage({ climate }: { readonly climate: unknown }) {
    const mutateAsync = vi.fn().mockResolvedValue({});
    render(
        <EntityPageBase
            entityType="destination"
            entityId="destination-1"
            initialMode="edit"
            zodSchema={DestinationUpdateInputSchema}
            entityData={{
                mode: 'edit',
                setMode: vi.fn(),
                switchToView: vi.fn(),
                switchToEdit: vi.fn(),
                entity: { name: 'Caseros', summary: 'Un resumen viejo del destino.', climate },
                isLoading: false,
                error: null,
                entityConfig: {
                    viewSections: [],
                    editSections: [summarySection, createClimateConsolidatedSection()]
                },
                userPermissions: [
                    PermissionEnum.DESTINATION_VIEW_ALL,
                    PermissionEnum.DESTINATION_UPDATE
                ],
                canView: true,
                canEdit: true,
                goToList: vi.fn(),
                goToView: vi.fn(),
                goToEdit: vi.fn(),
                updateMutation: { mutateAsync, isLoading: false }
            }}
        >
            <EntityEditContent
                entityType="destination"
                flat
            />
        </EntityPageBase>
    );
    return { mutateAsync };
}

const form = () => document.getElementById(ENTITY_EDIT_FORM_ID) as HTMLFormElement;

const change = (values: Readonly<Record<string, unknown>>) =>
    act(async () => {
        for (const [id, value] of Object.entries(values)) write(id, value);
    });

/** Submits as the browser does: a native constraint that fails stops it silently. */
const save = () =>
    act(async () => {
        if (form().checkValidity()) fireEvent.submit(form());
    });

beforeEach(() => vi.clearAllMocks());

describe('saving a destination (HOS-4607)', () => {
    it('saves another change of a destination without climate, and sends no climate', async () => {
        const { mutateAsync } = renderPage({ climate: null });
        expect(screen.getByText('Mejor estación para visitar')).toBeInTheDocument();

        await change({ summary: SUMMARY });
        await save();

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ summary: SUMMARY }));
    });

    it('sends no climate when a value was typed and erased', async () => {
        const { mutateAsync } = renderPage({ climate: null });

        await change({ 'climate.seasons.spring.avgTempMinC': 12 });
        await change({ 'climate.seasons.spring.avgTempMinC': '', summary: SUMMARY });
        await save();

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ summary: SUMMARY }));
    });

    it('asks in Spanish for the season when there is other climate data', async () => {
        const { mutateAsync } = renderPage({ climate: null });

        await change({
            'climate.seasons.spring.avgTempMinC': 12,
            'climate.seasons.spring.avgTempMaxC': 24
        });
        await save();

        await waitFor(() =>
            expect(document.getElementById('field-climate.bestSeason-error')).toHaveTextContent(
                MISSING_SEASON
            )
        );
        expect(mutateAsync).not.toHaveBeenCalled();
    });

    it('saves the best season alone', async () => {
        const { mutateAsync } = renderPage({ climate: null });

        await change({ 'climate.bestSeason': 'summer' });
        await save();

        await waitFor(() =>
            expect(mutateAsync).toHaveBeenCalledWith({
                climate: { bestSeason: 'summer', seasons: {} }
            })
        );
    });

    it('does not touch the stored climate when something else changes', async () => {
        const { mutateAsync } = renderPage({ climate: stored });

        await change({ summary: SUMMARY });
        await save();

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ summary: SUMMARY }));
    });

    it('erases one stored value and keeps the rest of the climate', async () => {
        const { mutateAsync } = renderPage({ climate: stored });

        await change({ 'climate.seasons.spring.rainfallMm': '' });
        await save();

        await waitFor(() =>
            expect(mutateAsync).toHaveBeenCalledWith({
                climate: {
                    ...stored,
                    seasons: { spring: { avgTempMinC: 12, avgTempMaxC: 24 } }
                }
            })
        );
    });

    it('leaves the destination without climate when every stored value is erased', async () => {
        const { mutateAsync } = renderPage({ climate: stored });

        await change({
            'climate.bestSeason': '',
            'climate.bestMonths.from': '',
            'climate.bestMonths.to': '',
            'climate.seasons.spring.avgTempMinC': '',
            'climate.seasons.spring.avgTempMaxC': '',
            'climate.seasons.spring.rainfallMm': ''
        });
        await save();

        await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ climate: null }));
    });
});
