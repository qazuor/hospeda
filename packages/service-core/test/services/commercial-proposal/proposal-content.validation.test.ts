import type { CommercialProposalContent, CommercialProposalDraftInput } from '@repo/schemas';
import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { ProposalCatalog } from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';
import { validateProposalDraft } from '../../../src/services/commercial-proposal/proposal-content.validation.js';
import {
    catalog,
    draft,
    line,
    OTHER_PLAN_VERSION,
    PHOTOS,
    RETIRED_PLAN_VERSION,
    refusal,
    stored,
    storedLine
} from './proposal-draft.fixtures.js';

function check(
    input: CommercialProposalDraftInput,
    previous: CommercialProposalContent | null = null,
    today: ProposalCatalog = catalog()
) {
    return refusal(() => validateProposalDraft({ input, stored: previous, catalog: today }));
}

const KEY = 'PROPOSAL_KEY_NOT_ALLOWED';

describe('validateProposalDraft - shape', () => {
    it('accepts a valid draft', () => {
        expect(check(draft())).toBeNull();
    });

    it('refuses a second line of one vertical, naming the second', () => {
        expect(check(draft({ lines: [line(), line()] }))).toEqual({
            reason: 'PROPOSAL_DUPLICATE_VERTICAL',
            path: 'lines.1'
        });
    });

    it.each([
        ['recipientName', { recipientName: 'Ana 🎉' }],
        ['recipientCompany', { recipientCompany: 'Łódź' }],
        ['items.1', { items: ['ok', 'no → ok'] }]
    ])('refuses unprintable text in %s without echoing it', (path, overrides) => {
        const input = draft(overrides);

        let message = '';
        try {
            validateProposalDraft({ input, stored: null, catalog: catalog() });
        } catch (error) {
            message = JSON.stringify([(error as Error).message, error]);
        }

        expect(check(input)).toEqual({ reason: 'PROPOSAL_TEXT_NOT_PRINTABLE', path });
        expect(message).not.toMatch(/🎉|Łódź|→/);
    });

    it('checks the shape of every line before the catalog of the first', () => {
        const input = draft({
            lines: [line({ planVersionId: OTHER_PLAN_VERSION })],
            items: ['✓']
        });

        expect(check(input)?.reason).toBe('PROPOSAL_TEXT_NOT_PRINTABLE');
    });
});

describe('validateProposalDraft - plan', () => {
    it('refuses a version the catalog of that vertical does not offer', () => {
        expect(check(draft({ lines: [line({ planVersionId: OTHER_PLAN_VERSION })] }))).toEqual({
            reason: 'PROPOSAL_PLAN_NOT_AVAILABLE',
            path: 'lines.0.planVersionId'
        });
    });

    it('refuses an offered version in another vertical, naming that line', () => {
        const input = draft({ lines: [line(), line({ vertical: VerticalEnum.VENUE })] });

        expect(check(input)?.path).toBe('lines.1.planVersionId');
    });

    it('accepts a retired version already stored in that line', () => {
        const input = draft({ lines: [line({ planVersionId: RETIRED_PLAN_VERSION })] });
        const previous = stored(storedLine({ planVersionId: RETIRED_PLAN_VERSION }));

        expect(check(input, previous)).toBeNull();
    });

    it('does not take a version stored in the line of another vertical', () => {
        const input = draft({ lines: [line({ planVersionId: RETIRED_PLAN_VERSION })] });
        const previous = stored(
            storedLine({ vertical: VerticalEnum.VENUE, planVersionId: RETIRED_PLAN_VERSION })
        );

        expect(check(input, previous)?.reason).toBe('PROPOSAL_PLAN_NOT_AVAILABLE');
    });
});

describe('validateProposalDraft - features', () => {
    const features = (...entitlements: { key: string; quota: number | null }[]) =>
        draft({ lines: [line({ entitlements })] });

    it.each([
        ['outside the allowed keys', [{ key: 'write_reviews', quota: null }], 0],
        ['of class BASE, even listed as allowed', [{ key: 'subscribe_to_plan', quota: null }], 0],
        [
            'repeated',
            [
                { key: 'view_basic_stats', quota: null },
                { key: 'view_basic_stats', quota: null }
            ],
            1
        ],
        ['with a quota on an unmetered key', [{ key: 'view_basic_stats', quota: 3 }], 0],
        ['with a negative quota', [{ key: 'can_use_calendar', quota: -1 }], 0],
        ['with a fractional quota', [{ key: 'can_use_calendar', quota: 1.5 }], 0],
        ['without its capability', [{ key: 'featured_event', quota: null }], 0]
    ])('refuses a feature %s', (_name, entitlements, index) => {
        expect(check(features(...entitlements))).toEqual({
            reason: KEY,
            path: `lines.0.entitlements.${index}`
        });
    });

    it('accepts a metered quota of zero, none, and a capability granted by the line', () => {
        expect(check(features({ key: 'can_use_calendar', quota: 0 }))).toBeNull();
        expect(check(features({ key: 'can_use_calendar', quota: null }))).toBeNull();
        expect(
            check(
                features(
                    { key: 'featured_event', quota: null },
                    { key: 'manage_venue_events', quota: null }
                )
            )
        ).toBeNull();
    });

    it('accepts a key stored in the line that the catalog no longer allows', () => {
        const previous = stored(
            storedLine({ entitlements: [{ key: 'write_reviews', label: 'x', quota: 2 }] })
        );

        expect(check(features({ key: 'write_reviews', quota: 9 }), previous)).toBeNull();
    });

    it('refuses a new quota on a stored key that had none and is not metered', () => {
        const previous = stored(
            storedLine({ entitlements: [{ key: 'view_basic_stats', label: 'x', quota: null }] })
        );

        expect(check(features({ key: 'view_basic_stats', quota: 3 }), previous)?.path).toBe(
            'lines.0.entitlements.0'
        );
    });
});

describe('validateProposalDraft - limits', () => {
    const limits = (...entries: { key: string; value: number }[]) =>
        draft({ lines: [line({ limits: entries })] });

    it.each([
        ['outside the allowed keys', [{ key: 'max_venues', value: 1 }], 0],
        ['negative', [{ key: 'max_accommodations', value: -1 }], 0],
        ['fractional', [{ key: 'max_accommodations', value: 0.5 }], 0],
        ['above unlimited', [{ key: 'max_accommodations', value: UNLIMITED_LIMIT_VALUE + 1 }], 0],
        [
            'repeated',
            [
                { key: 'max_accommodations', value: 1 },
                { key: 'max_accommodations', value: 2 }
            ],
            1
        ],
        ['without its capability', [{ key: 'max_venue_active_events', value: 1 }], 0]
    ])('refuses a limit %s', (_name, entries, index) => {
        expect(check(limits(...entries))).toEqual({
            reason: KEY,
            path: `lines.0.limits.${index}`
        });
    });

    it('accepts zero and unlimited', () => {
        expect(check(limits({ key: 'max_accommodations', value: 0 }))).toBeNull();
        expect(
            check(limits({ key: 'max_accommodations', value: UNLIMITED_LIMIT_VALUE }))
        ).toBeNull();
    });

    it('accepts a limit with its capability in the line', () => {
        const input = draft({
            lines: [
                line({
                    entitlements: [{ key: 'manage_venue_events', quota: null }],
                    limits: [{ key: 'max_venue_active_events', value: 3 }]
                })
            ]
        });

        expect(check(input)).toBeNull();
    });

    it('accepts a stored limit the catalog no longer allows', () => {
        const previous = stored(
            storedLine({ limits: [{ key: 'max_venues', label: 'x', value: 1 }] })
        );

        expect(check(limits({ key: 'max_venues', value: 4 }), previous)).toBeNull();
    });
});

describe('validateProposalDraft - empty line', () => {
    it('refuses a line with no features, limits or complements', () => {
        const input = draft({ lines: [line({ entitlements: [], limits: [] })] });

        expect(check(input)).toEqual({ reason: KEY, path: 'lines.0' });
    });

    it('accepts a line that only has a complement', () => {
        const input = draft({
            lines: [
                line({
                    entitlements: [],
                    limits: [],
                    complements: [{ addonVersionId: PHOTOS, quantity: 1 }]
                })
            ]
        });

        expect(
            check(
                input,
                null,
                catalog({
                    complements: [
                        {
                            addonId: PHOTOS,
                            addonVersionId: PHOTOS,
                            slug: 's',
                            name: 'n',
                            scope: 'LISTING',
                            entitlements: [],
                            limits: [],
                            allowsQuantity: true
                        }
                    ]
                })
            )
        ).toBeNull();
    });
});
