/** HOS-3290 (AC-4.8): what changed in the catalog since the draft was saved. */
import { describe, expect, it } from 'vitest';
import { buildProposalCatalogWarnings } from '../../../src/services/commercial-proposal/proposal-catalog-warnings.js';
import {
    catalog,
    catalogPlan,
    complement,
    OTHER_PLAN_VERSION,
    PHOTOS,
    RETIRED_ADDON,
    stored,
    storedLine
} from './proposal-draft.fixtures.js';

const labels = {
    planName: ({ fallback, locale }: { fallback: string; locale: string }) =>
        `${fallback} (${locale})`,
    entitlementLabel: () => 'x',
    limitLabel: () => 'x',
    addonName: () => 'x'
};

const quoted = (addonVersionId: string) => ({
    addonId: '00000000-0000-4000-8000-000000000010',
    addonVersionId,
    slug: 'a',
    name: 'A',
    quantity: 1
});

const warnings = ({
    offered = {},
    planName = 'Básico (es)',
    complements = [quoted(PHOTOS)],
    conditionsText = 'current'
}: {
    offered?: Parameters<typeof catalog>[0];
    planName?: string;
    complements?: ReturnType<typeof quoted>[];
    conditionsText?: string;
} = {}) =>
    buildProposalCatalogWarnings({
        draft: {
            locale: 'es',
            content: stored(storedLine({ planName, complements })),
            conditionsText
        },
        catalog: catalog({ complements: [complement()], ...offered }),
        labels,
        currentConditions: 'current'
    });

describe('buildProposalCatalogWarnings', () => {
    it('warns nothing when nothing changed', () => {
        expect(warnings()).toEqual([]);
    });

    it('warns a republished plan', () => {
        expect(
            warnings({ offered: { plans: [catalogPlan({ planVersionId: OTHER_PLAN_VERSION })] } })
        ).toEqual([{ code: 'PLAN_REPUBLISHED', path: 'lines.0' }]);
    });

    it('warns a renamed plan', () => {
        expect(warnings({ planName: 'Viejo (es)' })).toEqual([
            { code: 'PLAN_RENAMED', path: 'lines.0' }
        ]);
    });

    it('warns a retired plan once, without also calling it republished or renamed', () => {
        expect(warnings({ offered: { plans: [] }, planName: 'Viejo' })).toEqual([
            { code: 'PLAN_RETIRED', path: 'lines.0' }
        ]);
    });

    it('names the retired complement by its position', () => {
        expect(warnings({ complements: [quoted(PHOTOS), quoted(RETIRED_ADDON)] })).toEqual([
            { code: 'COMPLEMENT_RETIRED', path: 'lines.0.complements.1' }
        ]);
    });

    it('warns conditions that differ from the current ones', () => {
        expect(warnings({ conditionsText: 'older' })).toEqual([
            { code: 'CONDITIONS_CHANGED', path: 'conditions' }
        ]);
    });
});
