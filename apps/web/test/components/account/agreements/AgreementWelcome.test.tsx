import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementWelcome } from '../../../../src/components/account/agreements/AgreementWelcome.client';
import type { AgreedPlanEntry } from '../../../../src/lib/billing/agreed-plan-view';
import { agreementEntry } from '../../../lib/billing/agreed-plan-fixture';

const mocks = vi.hoisted(() => ({ welcomeSeen: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: mocks }));

const LISTING = '77777777-7777-4777-8777-777777777777';

function active(over: Partial<NonNullable<AgreedPlanEntry['welcome']>> = {}): AgreedPlanEntry {
    return agreementEntry({
        status: 'ACTIVE',
        authorize: null,
        welcome: {
            highlighted: true,
            included: { lines: [], items: [] },
            published: [],
            nextActions: [],
            ...over
        }
    });
}

const hrefs = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));

beforeEach(() => {
    vi.resetAllMocks();
    mocks.welcomeSeen.mockResolvedValue({ ok: true, data: null });
});

describe('AgreementWelcome', () => {
    it('highlights the welcome and acknowledges it once, even when effects run twice', () => {
        const entry = active();
        // StrictMode runs every effect twice, as a remount would.
        render(
            <StrictMode>
                <AgreementWelcome
                    entry={entry}
                    locale="es"
                />
            </StrictMode>
        );

        expect(screen.getByText('Tu acuerdo está activo')).toBeInTheDocument();
        expect(mocks.welcomeSeen).toHaveBeenCalledTimes(1);
        expect(mocks.welcomeSeen).toHaveBeenCalledWith({ agreementId: entry.agreementId });
    });

    it('keeps the summary reachable without highlighting or acknowledging it again', () => {
        render(
            <AgreementWelcome
                entry={active({
                    highlighted: false,
                    published: [{ vertical: 'venue', listingId: LISTING, name: 'La parrilla' }]
                })}
                locale="es"
            />
        );

        expect(screen.queryByText('Tu acuerdo está activo')).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'La parrilla' })).toHaveAttribute(
            'href',
            `/es/mi-cuenta/comercio/venue/${LISTING}/editar/`
        );
        expect(mocks.welcomeSeen).not.toHaveBeenCalled();
    });

    it('does not acknowledge under read-only impersonation or without a welcome', () => {
        render(
            <AgreementWelcome
                entry={active()}
                locale="es"
                readOnly
            />
        );
        render(
            <AgreementWelcome
                entry={agreementEntry()}
                locale="es"
            />
        );

        expect(mocks.welcomeSeen).not.toHaveBeenCalled();
    });

    it('offers one action per vertical, to routes that exist', () => {
        render(
            <AgreementWelcome
                entry={active({
                    nextActions: [
                        {
                            vertical: 'accommodation',
                            kind: 'CREATE_LISTING',
                            listingId: null,
                            name: null
                        },
                        {
                            vertical: 'venue',
                            kind: 'COMPLETE_LISTING',
                            listingId: LISTING,
                            name: 'La parrilla'
                        },
                        {
                            vertical: 'experience',
                            kind: 'CREATE_LISTING',
                            listingId: null,
                            name: null
                        },
                        { vertical: 'tourist', kind: 'USE_SERVICE', listingId: null, name: null },
                        {
                            vertical: 'partner',
                            kind: 'PARTNER_PROFILE',
                            listingId: null,
                            name: null
                        }
                    ]
                })}
                locale="es"
            />
        );

        expect(hrefs()).toEqual([
            '/es/publicar/',
            `/es/mi-cuenta/comercio/venue/${LISTING}/editar/`,
            '/es/publicar/experiencias/',
            '/es/mi-cuenta/',
            '/es/mi-cuenta/partner/'
        ]);
    });

    it('names each draft of one vertical so they can be told apart', () => {
        const other = '88888888-8888-4888-8888-888888888888';
        render(
            <AgreementWelcome
                entry={active({
                    nextActions: [
                        {
                            vertical: 'venue',
                            kind: 'COMPLETE_LISTING',
                            listingId: LISTING,
                            name: 'Uno'
                        },
                        {
                            vertical: 'venue',
                            kind: 'COMPLETE_LISTING',
                            listingId: other,
                            name: 'Dos'
                        }
                    ]
                })}
                locale="es"
            />
        );

        const links = screen.getAllByRole('link').map((link) => link.textContent);
        expect(links[0]).toMatch(/: Uno$/);
        expect(links[1]).toMatch(/: Dos$/);
    });
});
