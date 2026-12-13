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
        ['es', 'Bonificado por Hospeda'],
        ['en', 'Granted by Hospeda'],
        ['pt', 'Bonificado pela Hospeda']
    ] as const)('renders only the catalog name and localized badge in %s', (locale, badge) => {
        render(
            <GrantedPlans
                grants={[venue]}
                locale={locale}
            />
        );
        expect(screen.getByRole('heading', { name: venue.plan.name })).toBeInTheDocument();
        expect(screen.getByText(badge)).toBeInTheDocument();
        expect(screen.getByRole('article').textContent).toBe(`${venue.plan.name}${badge}`);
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
        expect(screen.getByRole('heading', { name: experience.plan.name })).toBeInTheDocument();
    });
});
