import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findActiveUserMock, buildActorForUserMock } = vi.hoisted(() => ({
    findActiveUserMock: vi.fn(),
    buildActorForUserMock: vi.fn()
}));

vi.mock('../../../src/middlewares/active-user-lookup', () => ({
    findActiveUserForActor: findActiveUserMock
}));
vi.mock('../../../src/middlewares/actor', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/actor')>()),
    buildActorForUser: buildActorForUserMock
}));

import { createDefaultConversationDeps } from '../../../src/whatsapp/agent/conversation-deps';

/**
 * HOS-2185 H1: the production `buildActor` port resolves the user through the
 * shared active-account lookup (the MCP precedent) BEFORE building the actor.
 */

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';

describe('createDefaultConversationDeps: buildActor', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should resolve to null, without building an actor, when the account is banned or deleted', async () => {
        // Arrange
        findActiveUserMock.mockResolvedValue(null);
        const deps = createDefaultConversationDeps({ sendReply: vi.fn() });

        // Act
        const actor = await deps.buildActor({ userId: USER_ID });

        // Assert
        expect(actor).toBeNull();
        expect(findActiveUserMock).toHaveBeenCalledWith({ userId: USER_ID });
        expect(buildActorForUserMock).not.toHaveBeenCalled();
    });

    it('should build the actor from the full user row, with its verification and password flags', async () => {
        // Arrange
        const user = {
            id: USER_ID,
            name: 'Ana',
            email: 'ana@test.dev',
            image: null,
            emailVerified: false,
            mustChangePassword: true
        };
        findActiveUserMock.mockResolvedValue(user);
        buildActorForUserMock.mockResolvedValue({ id: USER_ID });
        const deps = createDefaultConversationDeps({ sendReply: vi.fn() });

        // Act
        const actor = await deps.buildActor({ userId: USER_ID });

        // Assert
        expect(actor).toEqual({ id: USER_ID });
        expect(buildActorForUserMock).toHaveBeenCalledWith({ user });
    });
});
