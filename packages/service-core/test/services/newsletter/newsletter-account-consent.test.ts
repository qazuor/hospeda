import { NewsletterSourceEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runNewsletterBulkSubscribe } from '../../../src/services/newsletter/newsletter-bulk-subscribe.js';
import { NewsletterSubscriberService } from '../../../src/services/newsletter/newsletter-subscriber.service.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const insert = vi.hoisted(() => vi.fn());
const promoteProfile = vi.hoisted(() => vi.fn());
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    NewsletterSubscriberModel: class {
        readonly insertAccountConsent = insert;
        readonly promotePendingProfileSubscription = promoteProfile;
    }
}));

const now = new Date('2026-12-08T12:00:00Z');
const input = {
    userId: '22222222-2222-4222-b222-222222222222',
    email: 'User@example.test',
    locale: 'pt' as const,
    source: NewsletterSourceEnum.SIGNUP_DEFAULT,
    consent: { ip: '192.0.2.5', ua: 'test', version: 'hos-2940-signup-v1' }
};
const dispatcher = { sendVerification: vi.fn(), sendWelcome: vi.fn() };
const service = new NewsletterSubscriberService(
    {},
    { hmacSecret: 'test', clock: { now: () => now }, notificationDispatcher: dispatcher }
);

describe('insert-only newsletter subscriber service', () => {
    beforeEach(() => vi.resetAllMocks());

    it.each([
        ['ensureDefaultSubscription', 'active', now, null],
        ['recordRefusal', 'unsubscribed', null, now]
    ] as const)('uses %s to create %s without email', async (method, status, verifiedAt, unsubscribedAt) => {
        insert.mockResolvedValue({ status: 'created', id: 'subscriber-id' });

        const outcome = await service[method](input);

        expect(outcome.data).toEqual({ status: 'created' });
        expect(insert).toHaveBeenCalledWith({
            row: {
                userId: input.userId,
                email: 'user@example.test',
                locale: 'pt',
                source: 'signup_default',
                channel: 'email',
                status,
                subscribedAt: now,
                verifiedAt,
                unsubscribedAt,
                consentIp: '192.0.2.5',
                consentUa: 'test',
                consentVersion: 'hos-2940-signup-v1'
            }
        });
        expect(dispatcher.sendWelcome).not.toHaveBeenCalled();
        expect(dispatcher.sendVerification).not.toHaveBeenCalled();
    });

    it.each([
        'ensureDefaultSubscription',
        'recordRefusal'
    ] as const)('reports an existing row from %s', async (method) => {
        insert.mockResolvedValue({ status: 'skipped_existing' });

        const outcome = await service[method](input);

        expect(outcome.data).toEqual({ status: 'skipped_existing' });
    });

    it('reports accounts that became ineligible after the bulk scan', async () => {
        insert.mockResolvedValue({ status: 'skipped_ineligible' });

        const outcome = await service.ensureDefaultSubscription(input);

        expect(outcome.data).toEqual({ status: 'skipped_ineligible' });
    });

    it('does not promote or welcome a pending row that appeared after the profile eligibility check', async () => {
        const id = '11111111-1111-4111-a111-111111111111';
        insert.mockResolvedValue({ status: 'skipped_existing' });
        promoteProfile.mockResolvedValueOnce({ id, locale: 'pt' });
        const actor = { id: input.userId, roles: [], permissions: [], emailVerified: true };

        await expect(service.subscribeOnProfileCompletion(actor, input)).resolves.toMatchObject({
            data: { status: 'skipped_existing' }
        });

        expect(dispatcher.sendWelcome).not.toHaveBeenCalled();
    });

    it.each([
        'created',
        'skipped_existing',
        'skipped_ineligible'
    ] as const)('sends a manual profile welcome only when the atomic insert returns created (%s)', async (status) => {
        const id = '11111111-1111-4111-a111-111111111111';
        insert.mockResolvedValue(status === 'created' ? { status, id } : { status });

        const outcome = await service.subscribeOnProfileCompletion(
            { id: input.userId, roles: [], permissions: [], emailVerified: true },
            input
        );

        expect(outcome.data).toEqual({ status });
        if (status === 'created') {
            expect(dispatcher.sendWelcome).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    subscriberId: id,
                    email: 'user@example.test',
                    locale: 'pt'
                })
            );
        } else {
            expect(dispatcher.sendWelcome).not.toHaveBeenCalled();
        }
    });

    it.each([
        'ensureDefaultSubscription',
        'recordRefusal'
    ] as const)('redacts the fingerprint and failed query parameters from %s logs', async (method) => {
        const logger = {
            ...serviceLogger,
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn()
        };
        const fingerprint = {
            ip: '192.0.2.55',
            ua: 'unique-newsletter-ua',
            version: input.consent.version
        };
        const values = [input.email, fingerprint.ip, fingerprint.ua];
        insert.mockRejectedValue(
            new Error(
                `Failed query: INSERT INTO newsletter_subscribers VALUES ($1, $2, $3)\nparams: ${values.join(',')}`
            )
        );
        setLogger(logger);
        try {
            const outcome = await service[method]({ ...input, consent: fingerprint });

            expect(outcome.error?.code).toBe('INTERNAL_ERROR');
            expect(logger.debug).toHaveBeenCalled();
            expect(logger.error).toHaveBeenCalledOnce();
            const logs = JSON.stringify([logger.debug.mock.calls, logger.error.mock.calls]);
            for (const value of values) expect(logs).not.toContain(value);
        } finally {
            setLogger(serviceLogger);
        }
    });
});

describe('bulk subscription command runner', () => {
    function fixture() {
        const accounts = [
            {
                userId: '1',
                email: 'eligible@example.test',
                locale: 'en',
                hasHistory: false,
                refusedAtSignup: false
            },
            {
                userId: '2',
                email: 'history@example.test',
                locale: 'es',
                hasHistory: true,
                refusedAtSignup: false
            },
            {
                userId: '3',
                email: 'refused@example.test',
                locale: 'es',
                hasHistory: false,
                refusedAtSignup: true
            }
        ];
        const ensureDefaultSubscription = vi.fn(async ({ userId }: { userId: string }) => {
            const row = accounts.find((a) => a.userId === userId);
            if (!row || row.hasHistory)
                throw new Error('A historical row must never reach the writer');
            row.hasHistory = true;
            return { data: { status: 'created' } } as const;
        });
        return {
            service: { ensureDefaultSubscription },
            model: {
                listBulkAccounts: vi.fn(async ({ after }: { after?: string }) =>
                    accounts.filter((u) => !after || u.userId > after).slice(0, 2)
                )
            }
        };
    }

    it('dry-run counts across pages and never writes', async () => {
        const deps = fixture();

        const report = await runNewsletterBulkSubscribe({ ...deps, mode: 'dry-run' });

        expect(report).toEqual({ created: 0, skipped: 2, wouldCreate: 1, failed: 0 });
        expect(deps.service.ensureDefaultSubscription).not.toHaveBeenCalled();
    });

    it('apply writes eligible users once and identifies the bulk cohort', async () => {
        const deps = fixture();

        const first = await runNewsletterBulkSubscribe({ ...deps, mode: 'apply' });
        const second = await runNewsletterBulkSubscribe({ ...deps, mode: 'apply' });

        expect(first).toEqual({ created: 1, skipped: 2, wouldCreate: 0, failed: 0 });
        expect(second).toEqual({ created: 0, skipped: 3, wouldCreate: 0, failed: 0 });
        expect(deps.service.ensureDefaultSubscription).toHaveBeenCalledExactlyOnceWith({
            userId: '1',
            email: 'eligible@example.test',
            locale: 'en',
            source: 'migration',
            consent: { version: 'hos-2940-bulk-v1' }
        });
    });
});
