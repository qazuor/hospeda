import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('links owner and listing names to their detail routes', () => {
    const source = readFileSync('src/routes/_authed/billing/owner-promotions.tsx', 'utf8');
    expect(source).toContain('to={ADMIN_ROUTES.users.detail}');
    expect(source).toContain('to={promotionEntityRoutes[row.entityType]}');
    expect(source).toContain('ownerDeleted');
    expect(source).toContain('entityDeleted');
});
