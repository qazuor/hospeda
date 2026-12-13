/**
 * @file completeProfile.test.ts
 *
 * Tests for UserService.completeProfile, UserService.skipSetPassword, and
 * UserService.markSetPasswordDone (SPEC-113 T-113-02 / T-113-03).
 *
 * `_userRequiresSetPassword` calls `getDb()` directly, so `@repo/db` is
 * partially mocked here: `getDb` returns a chainable query builder stub while
 * the rest of the package exports remain as-is.
 */

import { NewsletterSubscriberModel, UserModel } from '@repo/db';
import { NewsletterSourceEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { Actor } from '../../../src';
import { runNewsletterBulkSubscribe } from '../../../src/services/newsletter/newsletter-bulk-subscribe';
import { NewsletterSubscriberService } from '../../../src/services/newsletter/newsletter-subscriber.service';
import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectInternalError,
    expectNotFoundError,
    expectSuccess,
    expectUnauthorizedError
} from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

// ---------------------------------------------------------------------------
// Mock @repo/db so that getDb() returns a chainable stub.
// We only mock getDb — the model class and other exports use the real module.
// ---------------------------------------------------------------------------

const mockDbSelect = vi.fn();
const mockDbChain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis()
};

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        getDb: vi.fn(() => ({
            select: mockDbSelect.mockReturnValue(mockDbChain)
        }))
    };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const getUser = (overrides = {}) => createUser({ ...overrides });
const asMock = <T>(fn: T) => fn as unknown as Mock;

/** Sets up the getDb mock to return a specific list of account rows. */
function mockAccountQuery(rows: { providerId: string }[]) {
    // Make the chain thenable (i.e., awaitable) by resolving to `rows`
    vi.spyOn(mockDbChain, 'where').mockReturnValue(
        Promise.resolve(rows) as unknown as typeof mockDbChain
    );
}

// ---------------------------------------------------------------------------
// Tests: completeProfile
// ---------------------------------------------------------------------------

describe('UserService.completeProfile', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const userId = getMockId('user', 'user-1') as string;
    const actor = createActor({ id: userId, roles: [RoleEnum.USER], permissions: [] });

    beforeEach(() => {
        vi.clearAllMocks();
        userModelMock = createTypedModelMock(UserModel, ['findById', 'update']);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(UserService, userModelMock, loggerMock);
    });

    it('should persist profile fields and return profileCompleted + requiresSetPassword (success — credential user)', async () => {
        // Arrange
        const user = getUser({ id: userId, displayName: 'Old Name' });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({
            ...user,
            displayName: 'New Name',
            profileCompleted: true
        });
        // Credential user — no OAuth accounts
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act
        const result = await service.completeProfile(actor, {
            userId,
            firstName: 'New',
            lastName: 'Name',
            displayName: 'New Name',
            acceptedTerms: true
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.profileCompleted).toBe(true);
        expect(result.data?.requiresSetPassword).toBe(false);
        expect(asMock(userModelMock.update).mock.lastCall?.[1]).toMatchObject({
            displayName: 'New Name',
            profileCompleted: true
        });
    });

    it('should set requiresSetPassword = true for OAuth-only user', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'google' }]);

        // Act
        const result = await service.completeProfile(actor, {
            userId,
            firstName: 'OAuth',
            lastName: 'User',
            displayName: 'OAuth User',
            acceptedTerms: true
        });

        // Assert
        expectSuccess(result);
        expect(result.data?.requiresSetPassword).toBe(true);
    });

    it('persists refusal with profile completion so bulk skips even without a subscriber row', async () => {
        const user = getUser({ id: userId, emailVerified: true });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockImplementation(async (_where, patch) => ({
            ...user,
            ...patch
        }));
        mockAccountQuery([{ providerId: 'credential' }]);

        const result = await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            acceptedTerms: true,
            newsletterOptIn: false
        });
        const insert = vi.spyOn(NewsletterSubscriberModel.prototype, 'insertAccountConsent');
        insert.mockRejectedValueOnce(new Error('Newsletter table unavailable'));
        const writer = new NewsletterSubscriberService({}, { hmacSecret: '' });
        const refusal = await writer.recordRefusal({
            userId,
            email: user.email,
            source: NewsletterSourceEnum.ACCOUNT_PREFERENCES,
            consent: { version: 'spec-113-v1' }
        });
        expect(insert).toHaveBeenCalledOnce();
        expect(refusal.error?.code).toBe('INTERNAL_ERROR');
        insert.mockRestore();
        // The only remaining evidence after the subscriber write fails is the user patch.
        const persisted = asMock(userModelMock.update).mock.lastCall?.[1];
        const ensureDefaultSubscription = vi
            .fn()
            .mockResolvedValue({ data: { status: 'created' } });
        const bulk = await runNewsletterBulkSubscribe({
            model: {
                listBulkAccounts: async ({ after }) =>
                    after
                        ? []
                        : [
                              {
                                  userId,
                                  email: user.email,
                                  locale: 'en',
                                  hasHistory: false,
                                  refusedAtSignup: persisted?.newsletterProfileRefused === true
                              }
                          ]
            },
            service: { ensureDefaultSubscription },
            mode: 'apply'
        });

        expectSuccess(result);
        expect(persisted).toMatchObject({ profileCompleted: true, newsletterProfileRefused: true });
        expect(bulk).toMatchObject({ skipped: 1, created: 0 });
        expect(ensureDefaultSubscription).not.toHaveBeenCalled();
    });

    it('should auto-derive displayName from firstName + lastName when not provided', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act — no displayName provided
        await service.completeProfile(actor, {
            userId,
            firstName: 'Maria',
            lastName: 'Fernanda',
            acceptedTerms: true
        });

        // Assert — server derives `${firstName} ${lastName}`.trim()
        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.displayName).toBe('Maria Fernanda');
        expect(updateCall?.firstName).toBe('Maria');
        expect(updateCall?.lastName).toBe('Fernanda');
    });

    it('should use provided displayName over the auto-derived one', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act — explicit displayName overrides the firstName+lastName derivation
        await service.completeProfile(actor, {
            userId,
            firstName: 'Maria',
            lastName: 'Fernanda',
            displayName: 'Mafer',
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.displayName).toBe('Mafer');
    });

    it('should persist phone into contactInfo.mobilePhone', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act
        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            phone: '+5493415551234',
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.contactInfo?.mobilePhone).toBe('+5493415551234');
    });

    it.each([
        ['3442 45-2345', '+5493442452345'],
        ['03442 15 45-2345', '+5493442452345'],
        ['+54 3442 45-2345', '+5493442452345']
    ])('normalizes the human phone %s to %s before storing (HOS-2034)', async (phone, stored) => {
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            phone,
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.contactInfo?.mobilePhone).toBe(stored);
    });

    it('should persist locale into settings.languageWeb', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act
        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            locale: 'pt',
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.settings?.languageWeb).toBe('pt');
    });

    // ── theme (HOS-313) ──────────────────────────────────────────────────────

    it('should persist theme into settings.themeWeb', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act
        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            theme: 'dark',
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.settings?.themeWeb).toBe('dark');
    });

    it('should not set settings.themeWeb when theme is not provided', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act
        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            acceptedTerms: true
        });

        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.settings?.themeWeb).toBeUndefined();
    });

    it('should merge theme AND locale into settings without clobbering each other or pre-existing keys', async () => {
        // Arrange — the user already has an unrelated settings key plus an
        // existing languageWeb. Regression guard: `expect.objectContaining`
        // would stay green even if the merge silently dropped a sibling key,
        // so this asserts the FULL settings object instead.
        const user = getUser({
            id: userId,
            settings: {
                languageWeb: 'en',
                notifications: {
                    enabled: true,
                    allowEmails: true,
                    allowPush: false,
                    allowSms: false
                }
            }
        });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, profileCompleted: true });
        mockAccountQuery([{ providerId: 'credential' }]);

        // Act — only theme changes; locale is omitted this time.
        await service.completeProfile(actor, {
            userId,
            firstName: 'Test',
            lastName: 'User',
            theme: 'light',
            acceptedTerms: true
        });

        // Assert — full settings object: languageWeb and notifications survive
        // untouched, themeWeb is added.
        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall?.settings).toEqual({
            languageWeb: 'en',
            notifications: { enabled: true, allowEmails: true, allowPush: false, allowSms: false },
            themeWeb: 'light'
        });
    });

    it('should return FORBIDDEN when actor is not acting on their own profile', async () => {
        // Arrange
        const otherUserId = getMockId('user', 'other-user') as string;
        const result = await service.completeProfile(actor, {
            userId: otherUserId,
            firstName: 'Hacker',
            lastName: 'McAttack',
            acceptedTerms: true
        });
        expectForbiddenError(result);
    });

    it('should return NOT_FOUND when user does not exist', async () => {
        // Arrange
        asMock(userModelMock.findById).mockResolvedValue(null);

        // Act
        const result = await service.completeProfile(actor, {
            userId,
            firstName: 'Ghost',
            lastName: 'User',
            acceptedTerms: true
        });
        expectNotFoundError(result);
    });

    it('should return INTERNAL_ERROR when model.update returns null', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue(null);

        // Act
        const result = await service.completeProfile(actor, {
            userId,
            firstName: 'Some',
            lastName: 'User',
            acceptedTerms: true
        });
        expectInternalError(result);
    });

    it('should return UNAUTHORIZED when actor is undefined', async () => {
        const result = await service.completeProfile(undefined as unknown as Actor, {
            userId,
            firstName: 'Some',
            lastName: 'User',
            acceptedTerms: true
        });
        expectUnauthorizedError(result);
    });
});

// ---------------------------------------------------------------------------
// Tests: skipSetPassword
// ---------------------------------------------------------------------------

describe('UserService.skipSetPassword', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const userId = getMockId('user', 'user-2') as string;
    const actor = createActor({ id: userId, roles: [RoleEnum.USER], permissions: [] });

    beforeEach(() => {
        vi.clearAllMocks();
        userModelMock = createTypedModelMock(UserModel, ['findById', 'update']);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(UserService, userModelMock, loggerMock);
    });

    it('should flip setPasswordPrompted = true and return credentialCreated = false', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, setPasswordPrompted: true });

        // Act
        const result = await service.skipSetPassword(actor, { userId });

        // Assert
        expectSuccess(result);
        expect(result.data?.setPasswordPrompted).toBe(true);
        expect(result.data?.credentialCreated).toBe(false);
        const updateCall = asMock(userModelMock.update).mock.lastCall?.[1];
        expect(updateCall).toMatchObject({ setPasswordPrompted: true });
    });

    it('should return FORBIDDEN when actor acts on another user', async () => {
        const otherUserId = getMockId('user', 'other') as string;
        const result = await service.skipSetPassword(actor, { userId: otherUserId });
        expectForbiddenError(result);
    });

    it('should return NOT_FOUND when user does not exist', async () => {
        asMock(userModelMock.findById).mockResolvedValue(null);
        const result = await service.skipSetPassword(actor, { userId });
        expectNotFoundError(result);
    });

    it('should return INTERNAL_ERROR when model.update returns null', async () => {
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue(null);
        const result = await service.skipSetPassword(actor, { userId });
        expectInternalError(result);
    });

    it('should return UNAUTHORIZED when actor is undefined', async () => {
        const result = await service.skipSetPassword(undefined as unknown as Actor, { userId });
        expectUnauthorizedError(result);
    });
});

// ---------------------------------------------------------------------------
// Tests: markSetPasswordDone
// ---------------------------------------------------------------------------

describe('UserService.markSetPasswordDone', () => {
    let service: UserService;
    let userModelMock: UserModel;
    let loggerMock: ReturnType<typeof createLoggerMock>;
    const userId = getMockId('user', 'user-3') as string;
    const actor = createActor({ id: userId, roles: [RoleEnum.USER], permissions: [] });

    beforeEach(() => {
        vi.clearAllMocks();
        userModelMock = createTypedModelMock(UserModel, ['findById', 'update']);
        loggerMock = createLoggerMock();
        service = createServiceTestInstance(UserService, userModelMock, loggerMock);
    });

    it('should flip setPasswordPrompted = true and return credentialCreated = true', async () => {
        // Arrange
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue({ ...user, setPasswordPrompted: true });

        // Act
        const result = await service.markSetPasswordDone(actor, { userId });

        // Assert
        expectSuccess(result);
        expect(result.data?.setPasswordPrompted).toBe(true);
        expect(result.data?.credentialCreated).toBe(true);
    });

    it('should return FORBIDDEN when actor acts on another user', async () => {
        const otherUserId = getMockId('user', 'other2') as string;
        const result = await service.markSetPasswordDone(actor, { userId: otherUserId });
        expectForbiddenError(result);
    });

    it('should return NOT_FOUND when user does not exist', async () => {
        asMock(userModelMock.findById).mockResolvedValue(null);
        const result = await service.markSetPasswordDone(actor, { userId });
        expectNotFoundError(result);
    });

    it('should return INTERNAL_ERROR when model.update returns null', async () => {
        const user = getUser({ id: userId });
        asMock(userModelMock.findById).mockResolvedValue(user);
        asMock(userModelMock.update).mockResolvedValue(null);
        const result = await service.markSetPasswordDone(actor, { userId });
        expectInternalError(result);
    });

    it('should return UNAUTHORIZED when actor is undefined', async () => {
        const result = await service.markSetPasswordDone(undefined as unknown as Actor, { userId });
        expectUnauthorizedError(result);
    });
});
