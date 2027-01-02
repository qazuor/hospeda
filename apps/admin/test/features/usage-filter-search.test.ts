import { expect, it } from 'vitest';
import { Route } from '@/routes/_authed/clientes/oficios/usos';

it('keeps both selected identities from a shared address and discards malformed IDs', () => {
    const hostTradeId = 'be7aa24c-8e7b-4c08-93c9-748b552bd003';
    const hostUserId = 'be7aa24c-8e7b-4c08-93c9-748b552bd004';
    const validate = Route.options.validateSearch;
    if (typeof validate !== 'object' || !('parse' in validate))
        throw new Error('Expected a search schema');
    expect(validate.parse({ hostTradeId, hostUserId })).toEqual({ hostTradeId, hostUserId });
    expect(validate.parse({ hostTradeId: 'wrong', hostUserId })).toEqual({
        hostTradeId: undefined,
        hostUserId
    });
});
