import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GrantedPlans } from '@/components/account/GrantedPlans.client';

const venue = {
    vertical: 'venue',
    plan: { slug: 'new-venue-plan', name: 'Venue catalog title' },
    reason: 'Internal admin note'
};
const experience = {
    vertical: 'experience',
    plan: { slug: 'new-experience-plan', name: 'Experience catalog title' }
};

describe('permanent grants on Mi suscripción', () => {
    it.each([
        ['es', 'Comer y salir', 'Bonificado por Hospeda'],
        ['en', 'Food & nightlife', 'Granted by Hospeda'],
        ['pt', 'Comer e sair', 'Bonificado pela Hospeda']
    ] as const)('names the vertical, catalog plan and badge in %s', (locale, vertical, badge) => {
        const name = `${vertical} · ${venue.plan.name}`;
        render(
            <GrantedPlans
                grants={[venue]}
                locale={locale}
            />
        );
        expect(screen.getByRole('heading', { name })).toBeInTheDocument();
        expect(screen.getByText(badge)).toBeInTheDocument();
        expect(screen.getByRole('article').textContent).toBe(`${name}${badge}`);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        expect(screen.queryByTestId('my-subscription-next-charge')).not.toBeInTheDocument();
    });

    it('renders a separate catalog row for the anchored vertical', () => {
        render(
            <GrantedPlans
                grants={[venue, experience]}
                locale="es"
            />
        );
        expect(screen.getAllByRole('article')).toHaveLength(2);
        expect(
            screen.getByRole('heading', { name: `Experiencias · ${experience.plan.name}` })
        ).toBeInTheDocument();
    });

    // HOS-3138: the card said only the plan name, so «Premium» could belong to any vertical.
    it.each([
        ['es', 'Alojamiento · Premium'],
        ['en', 'Accommodation · Premium'],
        ['pt', 'Hospedagem · Premium']
    ] as const)('names an accommodation grant like the account home in %s', (locale, name) => {
        render(
            <GrantedPlans
                grants={[
                    { vertical: 'accommodation', plan: { slug: 'new-premium', name: 'Premium' } }
                ]}
                locale={locale}
            />
        );
        expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    });
});
