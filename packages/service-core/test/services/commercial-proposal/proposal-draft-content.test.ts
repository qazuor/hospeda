import type { CommercialProposalDefaults, CommercialProposalDraftInput } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type {
    ProposalLabelResolverPort,
    ProposalPlanVersion
} from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import {
    buildProposalDraftValues,
    type StoredProposalDraft
} from '../../../src/services/commercial-proposal/proposal-draft-content.js';
import {
    ADDON_ID,
    catalog,
    catalogPlan,
    complement,
    draft,
    line,
    OTHER_PLAN_VERSION,
    PHOTOS,
    PLAN_ID,
    PLAN_VERSION,
    RETIRED_ADDON,
    refusal,
    stored,
    storedLine
} from './proposal-draft.fixtures.js';

/** Names every label with its kind, key and language, so a re-resolution shows. */
const labels: ProposalLabelResolverPort = {
    planName: ({ slug, fallback, locale }) => `plan:${slug}:${fallback}:${locale}`,
    entitlementLabel: ({ vertical, key, locale }) => `feature:${vertical}:${key}:${locale}`,
    limitLabel: ({ key, locale }) => `limit:${key}:${locale}`,
    addonName: ({ slug, fallback, locale }) => `addon:${slug}:${fallback}:${locale}`
};

const defaults: CommercialProposalDefaults = {
    validityDays: 15,
    conditions: { es: 'Condiciones nuevas', en: 'New conditions', pt: '' }
};

function version(overrides: Partial<ProposalPlanVersion> = {}): ProposalPlanVersion {
    return {
        ...catalogPlan(),
        vertical: 'accommodation' as ProposalPlanVersion['vertical'],
        current: true,
        sellable: true,
        baseEntitlements: [],
        baseLimits: [],
        ...overrides
    };
}

/** The features and limits of `catalogPlan`, as a line. */
const BASE = {
    entitlements: [
        { key: 'publish_accommodations', quota: null },
        { key: 'can_use_calendar', quota: 5 }
    ],
    limits: [{ key: 'max_accommodations', value: 1 }]
};

function build({
    overrides = {},
    previous = null,
    planVersions = [version()]
}: {
    overrides?: Partial<CommercialProposalDraftInput>;
    previous?: StoredProposalDraft | null;
    planVersions?: ProposalPlanVersion[];
} = {}) {
    return buildProposalDraftValues({
        input: draft({ lines: [line(BASE)], ...overrides }),
        stored: previous,
        catalog: catalog({ complements: [complement()] }),
        planVersions,
        labels,
        defaults
    });
}

const lineOf = (values: ReturnType<typeof build>) => values.content.lines[0]!;

function previousDraft(overrides: Partial<StoredProposalDraft> = {}): StoredProposalDraft {
    return {
        locale: 'es',
        conditionsText: 'Condiciones guardadas',
        content: stored(
            storedLine({
                planName: 'Plan guardado',
                entitlements: [
                    { key: 'publish_accommodations', label: 'Publicar guardado', quota: null }
                ],
                limits: [{ key: 'max_accommodations', label: 'Límite guardado', value: 1 }],
                complements: [
                    {
                        addonId: ADDON_ID,
                        addonVersionId: PHOTOS,
                        slug: 'extra-photos-20',
                        name: 'Fotos guardadas',
                        quantity: 1
                    }
                ]
            })
        ),
        ...overrides
    };
}

const withPhotos = line({ ...BASE, complements: [{ addonVersionId: PHOTOS, quantity: 2 }] });

describe('buildProposalDraftValues - row', () => {
    it('writes the whole row, taking ids and names from the catalog', () => {
        const values = build({
            overrides: { lines: [withPhotos], items: ['Fotógrafo'], recipientCompany: '' }
        });

        expect(values).toEqual({
            locale: 'es',
            recipientName: 'Ana',
            recipientEmail: 'ana@example.com',
            recipientCompany: null,
            amountMinor: 1000,
            cycle: 'monthly',
            paymentMethod: 'CARD',
            validityDays: 15,
            conditionsText: 'Condiciones nuevas',
            content: {
                schemaVersion: 1,
                items: ['Fotógrafo'],
                lines: [
                    {
                        vertical: 'accommodation',
                        planId: PLAN_ID,
                        planVersionId: PLAN_VERSION,
                        planName: 'plan:owner-basico:Básico:es',
                        adjusted: false,
                        entitlements: [
                            {
                                key: 'publish_accommodations',
                                label: 'feature:accommodation:publish_accommodations:es',
                                quota: null
                            },
                            {
                                key: 'can_use_calendar',
                                label: 'feature:accommodation:can_use_calendar:es',
                                quota: 5
                            }
                        ],
                        limits: [
                            {
                                key: 'max_accommodations',
                                label: 'limit:max_accommodations:es',
                                value: 1
                            }
                        ],
                        complements: [
                            {
                                addonId: ADDON_ID,
                                addonVersionId: PHOTOS,
                                slug: 'extra-photos-20',
                                name: 'addon:extra-photos-20:Fotos:es',
                                quantity: 2
                            }
                        ]
                    }
                ]
            }
        });
    });

    it('keeps the recipient company when there is one', () => {
        expect(build({ overrides: { recipientCompany: 'Hotel Sol' } }).recipientCompany).toBe(
            'Hotel Sol'
        );
    });

    it('refuses a plan version that was not read', () => {
        expect(refusal(() => build({ planVersions: [] }))).toEqual({
            reason: 'PROPOSAL_PLAN_NOT_AVAILABLE',
            path: 'lines.0.planVersionId'
        });
    });
});

describe('buildProposalDraftValues - adjusted', () => {
    const adjusted = (overrides: Parameters<typeof line>[0]) =>
        lineOf(build({ overrides: { lines: [line({ ...BASE, ...overrides })] } })).adjusted;

    it.each([
        ['a feature removed', { entitlements: [BASE.entitlements[0]!] }],
        [
            'a feature added',
            { entitlements: [...BASE.entitlements, { key: 'view_basic_stats', quota: null }] }
        ],
        [
            'a quota changed',
            { entitlements: [BASE.entitlements[0]!, { key: 'can_use_calendar', quota: 6 }] }
        ],
        [
            'a quota removed',
            { entitlements: [BASE.entitlements[0]!, { key: 'can_use_calendar', quota: null }] }
        ],
        ['a limit changed', { limits: [{ key: 'max_accommodations', value: 2 }] }],
        ['a limit removed', { limits: [] }]
    ])('is true with %s', (_name, overrides) => {
        expect(adjusted(overrides)).toBe(true);
    });

    it('is false for the base values in any order', () => {
        expect(adjusted({ entitlements: [...BASE.entitlements].reverse() })).toBe(false);
    });

    it('ignores BASE keys of the plan version and complements', () => {
        const plan = version({
            entitlements: [...catalogPlan().entitlements, { key: 'subscribe_to_plan', quota: null }]
        });
        const values = build({ overrides: { lines: [withPhotos] }, planVersions: [plan] });

        expect(lineOf(values).adjusted).toBe(false);
    });

    it('compares with the retired version the draft was built on', () => {
        const retired = version({
            current: false,
            sellable: false,
            limits: [{ key: 'max_accommodations', value: 9 }]
        });

        expect(lineOf(build({ planVersions: [retired] })).adjusted).toBe(true);
    });
});

describe('buildProposalDraftValues - stored names', () => {
    const save = (
        overrides: Partial<CommercialProposalDraftInput> = {},
        planVersions?: ProposalPlanVersion[]
    ) =>
        lineOf(
            build({
                overrides: { lines: [withPhotos], ...overrides },
                previous: previousDraft(),
                planVersions
            })
        );

    it('keeps what did not change and resolves what is new', () => {
        const saved = save();

        expect(saved.planName).toBe('Plan guardado');
        expect(saved.entitlements.map((entry) => entry.label)).toEqual([
            'Publicar guardado',
            'feature:accommodation:can_use_calendar:es'
        ]);
        expect(saved.limits[0]?.label).toBe('Límite guardado');
        expect(saved.complements[0]).toMatchObject({ name: 'Fotos guardadas', quantity: 2 });
    });

    it('resolves everything again in another language', () => {
        const saved = save({ locale: 'en' });

        expect(saved.planName).toBe('plan:owner-basico:Básico:en');
        expect(saved.entitlements[0]?.label).toBe(
            'feature:accommodation:publish_accommodations:en'
        );
        expect(saved.limits[0]?.label).toBe('limit:max_accommodations:en');
        expect(saved.complements[0]?.name).toBe('addon:extra-photos-20:Fotos:en');
    });

    it('refreshes the whole line when its plan version changes', () => {
        const saved = save({ lines: [{ ...withPhotos, planVersionId: OTHER_PLAN_VERSION }] }, [
            version({ planVersionId: OTHER_PLAN_VERSION, slug: 'owner-pro', name: 'Pro' })
        ]);

        expect(saved.planName).toBe('plan:owner-pro:Pro:es');
        expect(saved.limits[0]?.label).toBe('limit:max_accommodations:es');
        expect(saved.complements[0]?.name).toBe('addon:extra-photos-20:Fotos:es');
    });

    it('builds an add-on no longer offered from the stored snapshot', () => {
        const previous = previousDraft({
            content: stored(
                storedLine({
                    complements: [
                        {
                            addonId: PLAN_ID,
                            addonVersionId: RETIRED_ADDON,
                            slug: 'old',
                            name: 'Viejo',
                            quantity: 1
                        }
                    ]
                })
            )
        });
        const chosen = line({
            ...BASE,
            complements: [{ addonVersionId: RETIRED_ADDON, quantity: 1 }]
        });

        const kept = lineOf(build({ overrides: { lines: [chosen] }, previous }));
        const translated = lineOf(
            build({ overrides: { lines: [chosen], locale: 'pt' }, previous })
        );

        expect(kept.complements[0]).toMatchObject({ addonId: PLAN_ID, slug: 'old', name: 'Viejo' });
        expect(translated.complements[0]?.name).toBe('addon:old:Viejo:pt');
    });

    it('refuses an add-on neither offered nor stored', () => {
        const chosen = line({
            ...BASE,
            complements: [{ addonVersionId: RETIRED_ADDON, quantity: 1 }]
        });

        expect(refusal(() => build({ overrides: { lines: [chosen] } }))).toEqual({
            reason: 'PROPOSAL_COMPLEMENT_NOT_ALLOWED',
            path: 'lines.0.complements.0'
        });
    });
});

describe('buildProposalDraftValues - conditions', () => {
    const conditions = (
        overrides: Partial<CommercialProposalDraftInput>,
        previous: StoredProposalDraft | null = previousDraft()
    ) => build({ overrides, previous }).conditionsText;

    it('keeps the stored text until the current one is asked for', () => {
        expect(conditions({ conditions: 'keep' })).toBe('Condiciones guardadas');
        expect(conditions({ conditions: 'current' })).toBe('Condiciones nuevas');
    });

    it('takes the current text of the new language, even asking to keep', () => {
        expect(conditions({ conditions: 'keep', locale: 'en' })).toBe('New conditions');
    });

    it('falls back to Spanish for a language without text', () => {
        expect(conditions({ locale: 'pt' })).toBe('Condiciones nuevas');
    });

    it('takes the current text for a new draft', () => {
        expect(conditions({ conditions: 'keep', locale: 'en' }, null)).toBe('New conditions');
    });
});
