/**
 * @file brevo-group-early-notice.test.ts
 * @description HOS-3824 (AC-F7b-16.12): a Brevo notice of a group email ends on its person
 * whether it arrives before or after the id of the email is saved. The webhook, the direct email
 * service and the group sender are the real ones over a store in memory; the same race against
 * PostgreSQL is in `test/integration/webhooks/brevo-group-early-notice.test.ts`.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    record: vi.fn(),
    applyProviderEvent: vi.fn(),
    processBrevoWebhookEvent: vi.fn()
}));

vi.mock('../../../src/utils/env', () => ({
    env: { HOSPEDA_BREVO_WEBHOOK_SECRET: 'test-secret' }
}));
vi.mock('../../../src/utils/create-app', () => ({ createRouter: () => new Hono() }));
vi.mock('../../../src/middlewares/rate-limit', () => ({
    createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) =>
        next()
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../../src/lib/email-open-analytics', () => ({ captureEmailOpen: vi.fn() }));
vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        notificationLogModel: {},
        mailDeliveryEventModel: { record: mocks.record },
        // Built by default by the service and the engine; the test replaces the ones it uses.
        CommercialProposalSendsModel: class {},
        DirectEmailAudienceModel: class {},
        DirectEmailGroupSendModel: class {},
        DirectEmailMessageModel: class {},
        DirectEmailRecipientModel: class {},
        DirectEmailSuppressionModel: class {}
    };
});
vi.mock('@repo/notifications', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/notifications')>()),
    recordProviderHardBounce: vi.fn().mockResolvedValue({ inserted: true })
}));
vi.mock('../../../src/routes/direct-email/_singletons', () => ({
    getDirectEmailMessageService: () => ({ applyProviderEvent: mocks.applyProviderEvent })
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        NewsletterTrackingService: class {
            processBrevoWebhookEvent = mocks.processBrevoWebhookEvent;
        }
    };
});

import type { EarlyDirectEmailNotice, RecordMailDeliveryEventInput } from '@repo/db';
import { DirectEmailGroupSender, DirectEmailMessageService } from '@repo/service-core';
import { _brevoWebhookHandler } from '../../../src/routes/webhooks/brevo';

const MESSAGE_ID = '<group-1@brevo>';
const EMAIL = 'laura@example.com';
const app = new Hono().post('/brevo/:token', _brevoWebhookHandler);

const post = async (name: string) =>
    app.request('/brevo/test-secret', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            event: name,
            email: EMAIL,
            'message-id': MESSAGE_ID,
            ts_event: 1_796_119_200
        })
    });

/** One person of a group send, the notices stored, and the addresses suppressed. */
function createStore() {
    const person = { email: EMAIL, status: 'sending', providerMessageId: null as string | null };
    const notices = new Map<string, EarlyDirectEmailNotice>();
    const suppressed = new Set<string>();
    const service = new DirectEmailMessageService(
        {},
        {
            recipientModel: {
                findOne: async (where: { readonly providerMessageId: string }) =>
                    person.providerMessageId === where.providerMessageId ? person : null,
                applyProviderEvent: async ({ event }: EarlyDirectEmailNotice) => {
                    if (person.status === 'bounced') return;
                    if (event === 'hard_bounce') person.status = 'bounced';
                    if (event === 'delivered') person.status = 'delivered';
                }
            } as never,
            suppressionModel: {
                insertIfAbsent: async ({ email }: { readonly email: string }) => {
                    suppressed.add(email);
                }
            } as never
        }
    );
    /** A run of the engine with no active send left. */
    const runEngine = () =>
        new DirectEmailGroupSender(
            {},
            {
                mailer: { send: vi.fn() },
                siteUrl: 'https://hospeda.test',
                messageService: service,
                groupSendModel: {
                    acquire: async () => null,
                    findEarlyNotices: async () =>
                        [...notices.values()].filter(
                            (notice) => notice.providerMessageId === person.providerMessageId
                        )
                } as never
            }
        ).run();
    return {
        person,
        notices,
        suppressed,
        service,
        runEngine,
        saveId: () => Object.assign(person, { status: 'sent', providerMessageId: MESSAGE_ID })
    };
}

let store: ReturnType<typeof createStore>;

beforeEach(() => {
    store = createStore();
    mocks.record.mockReset();
    mocks.record.mockImplementation(async (input: RecordMailDeliveryEventInput) => {
        const key = `${input.providerMessageId} ${input.event} ${input.occurredAt.getTime()}`;
        const inserted = !store.notices.has(key);
        store.notices.set(key, {
            providerMessageId: input.providerMessageId,
            event: input.event as EarlyDirectEmailNotice['event'],
            at: input.occurredAt
        });
        return { inserted };
    });
    mocks.applyProviderEvent.mockReset();
    mocks.applyProviderEvent.mockImplementation((input: EarlyDirectEmailNotice) =>
        store.service.applyProviderEvent(input)
    );
    mocks.processBrevoWebhookEvent.mockReset();
    mocks.processBrevoWebhookEvent.mockResolvedValue({ data: {} });
});

describe('AC-F7b-16.12: a notice of a group email ends on its person', () => {
    it('when it arrives after the id was saved, without storing it', async () => {
        store.saveId();
        expect((await post('delivered')).status).toBe(200);
        expect(store.person.status).toBe('delivered');
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it('when the id is saved after the webhook ended: the engine applies it', async () => {
        expect((await post('delivered')).status).toBe(200);
        expect(store.person.status).toBe('sending');
        store.saveId();

        await store.runEngine();

        expect(store.person.status).toBe('delivered');
    });

    it('when the id is saved while the webhook stores it: its second try applies it', async () => {
        const write = mocks.record.getMockImplementation();
        mocks.record.mockImplementationOnce(async (input) => {
            const result = await write?.(input);
            store.saveId();
            return result;
        });

        expect((await post('delivered')).status).toBe(200);

        expect(store.person.status).toBe('delivered');
    });

    it('suppresses the address of an early hard bounce', async () => {
        await post('hard_bounce');
        expect(store.suppressed.size).toBe(0);
        store.saveId();

        await store.runEngine();

        expect(store.person.status).toBe('bounced');
        expect([...store.suppressed]).toEqual([EMAIL]);
    });

    it('changes nothing when it is repeated', async () => {
        await post('hard_bounce');
        store.saveId();
        await store.runEngine();
        const after = structuredClone(store.person);

        await store.runEngine();
        await post('hard_bounce');
        await post('delivered');

        expect(store.person).toEqual(after);
        expect(store.suppressed.size).toBe(1);
    });
});

describe('the second try of the webhook', () => {
    it.each([
        'delivered',
        'soft_bounce',
        'hard_bounce'
    ])('looks again for %s, after the notice is stored', async (name) => {
        await post(name);

        expect(mocks.applyProviderEvent).toHaveBeenCalledTimes(2);
        expect(mocks.applyProviderEvent.mock.calls[1]).toEqual(
            mocks.applyProviderEvent.mock.calls[0]
        );
    });

    it('does not look for the kinds that never move a direct email', async () => {
        for (const name of ['deferred', 'blocked', 'spam', 'error']) await post(name);
        expect(mocks.record).toHaveBeenCalledTimes(4);
        expect(mocks.applyProviderEvent).not.toHaveBeenCalled();
    });

    it('waits for the notice to be stored', async () => {
        let stored: () => void = () => undefined;
        mocks.record.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    stored = () => resolve({ inserted: true });
                })
        );
        const response = post('delivered');
        await vi.waitFor(() => expect(mocks.record).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mocks.applyProviderEvent).toHaveBeenCalledTimes(1);

        stored();

        expect((await response).status).toBe(200);
        expect(mocks.applyProviderEvent).toHaveBeenCalledTimes(2);
    });

    it('answers 503 when it fails, and the repeat tries again although the notice was stored', async () => {
        const nobody = { matched: false };
        mocks.applyProviderEvent
            .mockResolvedValueOnce(nobody)
            .mockRejectedValueOnce(new Error('down'))
            // Brevo repeats, and the first look still finds nobody.
            .mockResolvedValueOnce(nobody);

        expect((await post('delivered')).status).toBe(503);
        expect(mocks.processBrevoWebhookEvent).not.toHaveBeenCalled();
        store.saveId();
        expect((await post('delivered')).status).toBe(200);

        expect(store.notices.size).toBe(1);
        expect(mocks.applyProviderEvent).toHaveBeenCalledTimes(4);
        expect(store.person.status).toBe('delivered');
    });
});
