/** HOS-4624: a deleted account is said in words, and its placeholders are never a name. */
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { InsightCustomer } from '@/features/billing-insights/components/InsightCustomer';

vi.unmock('@/hooks/use-translations');
vi.mock('@/components/entity-ref/EntityRef', async () => {
    const { entityRefTitle } = await import('@/components/entity-ref/entity-ref-text');
    const { useTranslations } = await import('@/hooks/use-translations');
    const Title = ({ entity }: { entity: Parameters<typeof entityRefTitle>[0]['entity'] }) => {
        const { t } = useTranslations();
        return <p>{entityRefTitle({ entity, t })}</p>;
    };
    return { EntityRef: Title, EntityRefText: Title };
});

const ID = '11111111-1111-4111-8111-111111111111';
const closed = {
    id: ID,
    displayName: 'deleted-user',
    email: `deleted-${ID}@pseudonym.invalid`,
    deleted: true
};
const ana = { id: ID, displayName: 'Ana', email: 'ana@example.com', deleted: false };

it.each([
    ['a closed account', closed, undefined, 'Cuenta borrada'],
    ['a closed account with a subscription', closed, ID, 'Cuenta borrada'],
    ['a deleted account', { ...ana, deleted: true }, undefined, 'Ana (cuenta borrada)'],
    [
        'a deleted account with a subscription',
        { ...ana, deleted: true },
        ID,
        'Ana (cuenta borrada)'
    ],
    ['an account', ana, ID, 'Ana']
])('names %s', (_case, customer, subscriptionId, text) => {
    render(
        <InsightCustomer
            customer={customer}
            subscriptionId={subscriptionId}
            stale={false}
        />
    );
    expect(screen.getByText(text)).toBeInTheDocument();
});
