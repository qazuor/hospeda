import { ModerationStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, expect, it, vi } from 'vitest';
import { createMockDestination } from '../../../../packages/service-core/test/factories/destinationFactory';
import { createMockEvent } from '../../../../packages/service-core/test/factories/eventFactory';
import { createMockPost } from '../../../../packages/service-core/test/factories/postFactory';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';

const states = [ModerationStatusEnum.PENDING, ModerationStatusEnum.APPROVED];

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    class TestService {
        constructor(
            private readonly fixture:
                | typeof createMockDestination
                | typeof createMockPost
                | typeof createMockEvent
        ) {}

        async getAttractionsMap() {
            return new Map();
        }
        async adminList(_actor: unknown, query: { moderationState?: string }) {
            const items = states
                .filter((state) => !query.moderationState || state === query.moderationState)
                .map((moderationState) => this.fixture({ moderationState }));
            return { data: { items, total: items.length } };
        }
    }
    return {
        ...actual,
        DestinationService: class extends TestService {
            constructor() {
                super(createMockDestination);
            }
        },
        PostService: class extends TestService {
            constructor() {
                super((fields: Parameters<typeof createMockPost>[0]) =>
                    createMockPost({ ...fields, summary: 'A valid test summary' })
                );
            }
        },
        EventService: class extends TestService {
            constructor() {
                super(createMockEvent);
            }
        }
    };
});

let app: ReturnType<typeof initApp>;

beforeAll(() => {
    validateApiEnv();
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    app = initApp();
});

it.each([
    'destinations',
    'posts',
    'events'
])('returns only pending rows from %s', async (resource) => {
    const response = await app.request(`/api/v1/admin/${resource}?moderationState=PENDING`, {
        headers: {
            'user-agent': 'vitest',
            'x-mock-actor-id': crypto.randomUUID(),
            'x-mock-actor-role': RoleEnum.ADMIN,
            'x-mock-actor-permissions': JSON.stringify(Object.values(PermissionEnum))
        }
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({
        data: { items: [{ moderationState: 'PENDING' }], pagination: { total: 1 } }
    });
});
