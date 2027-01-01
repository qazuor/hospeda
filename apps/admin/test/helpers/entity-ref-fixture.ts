import type { EntityRef } from '@repo/schemas';

type NamedRef = Extract<EntityRef, { status: 'ok' }>;

/**
 * A reference that was found, as the API sends it.
 *
 * @param input - What differs from a named user.
 */
export function entityRefFixture(input: Partial<NamedRef> = {}): NamedRef {
    return {
        type: 'user',
        id: '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'Ana Pérez',
        context: [],
        status: 'ok',
        ...input
    };
}
