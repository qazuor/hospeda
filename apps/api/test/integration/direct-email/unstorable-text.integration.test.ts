/**
 * HOS-3250: a direct email or a template with text PostgreSQL cannot store
 * answers 400, writes and sends nothing, and leaves that text out of the logs.
 * Before, the write failed with a 500 and the model logged the whole row.
 */
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { directEmailMessages, directEmailTemplates, eq, getDb } from '@repo/db';
import {
    configureLogger,
    type LogEntry,
    LogLevel,
    registerHook,
    resetLoggerConfig,
    unregisterHook
} from '@repo/logger';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createProposalApp, proposalHeaders, seedStaff } from '../commercial-proposals/fixtures';

// The mock actor headers carry no name or email; a session does.
vi.mock('../../../src/utils/actor', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/utils/actor')>();
    return {
        ...original,
        getActorFromContext: (ctx: Parameters<typeof original.getActorFromContext>[0]) => ({
            ...original.getActorFromContext(ctx),
            name: 'Laura Vega',
            email: 'laura@hospeda.com.ar'
        })
    };
});

/** Found nowhere else, so a hit in the logs is a leak. */
const SECRET = 'Texto carmesi';
const doc = (text: string) => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }]
});

const lines: string[] = [];
const record = (...values: unknown[]) => {
    lines.push(
        values.map((value) => inspect(value, { depth: null, maxStringLength: null })).join(' ')
    );
};

describe('direct email text that cannot be stored', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    const provider = vi.fn(
        async (_url: unknown, _init?: unknown) =>
            new Response(JSON.stringify({ messageId: '<ok@brevo>' }), { status: 201 })
    );

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        vi.stubEnv('HOSPEDA_EMAIL_API_KEY', randomUUID());
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
    });
    beforeEach(() => {
        lines.length = 0;
        provider.mockClear();
        vi.stubGlobal('fetch', provider);
        configureLogger({
            LEVEL: LogLevel.DEBUG,
            TRUNCATE_LONG_TEXT: false,
            EXPAND_OBJECT_LEVELS: -1
        });
        for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(console, method).mockImplementation(record);
        }
        registerHook('direct-email-text', (entry: LogEntry) => record(entry));
    });
    afterEach(() => {
        unregisterHook('direct-email-text');
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        resetLoggerConfig();
    });
    afterAll(async () => {
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const post = (path: string, body: unknown) =>
        app.request(`/api/v1/admin/${path}`, {
            method: 'POST',
            headers: proposalHeaders({
                id: staffId,
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.DIRECT_EMAIL_SEND,
                    PermissionEnum.DIRECT_EMAIL_TEMPLATE_WRITE
                ]
            }),
            body: JSON.stringify(body)
        });
    const routes = {
        'direct-emails': () => ({
            subject: 'Asunto',
            bodyJson: doc('Hola'),
            recipients: [`ana-${randomUUID()}@example.test`],
            idempotencyKey: randomUUID()
        }),
        'direct-emails/test-send': () => ({ subject: 'Asunto', bodyJson: doc('Hola') }),
        'direct-email-templates': () => ({
            name: 'Plantilla',
            subject: 'Asunto',
            bodyJson: doc('Hola')
        })
    };
    const stored = async () => ({
        messages: await getDb()
            .select({ id: directEmailMessages.id })
            .from(directEmailMessages)
            .where(eq(directEmailMessages.sentBy, staffId)),
        templates: await getDb()
            .select({ id: directEmailTemplates.id })
            .from(directEmailTemplates)
            .where(eq(directEmailTemplates.createdBy, staffId))
    });

    it.each([
        ['a NUL', '\u0000'],
        ['a lone surrogate', '\ud800']
    ])('refuses %s with 400 on every write, off the logs', async (_case, bad) => {
        const text = `${SECRET}${bad}`;
        const cases = Object.entries(routes).flatMap(([path, valid]) =>
            [
                { subject: text },
                { bodyJson: doc(text) },
                ...(path === 'direct-email-templates' ? [{ name: text }] : [])
            ].map((invalid) => [path, { ...valid(), ...invalid }] as const)
        );

        for (const [path, body] of cases) {
            const response = await post(path, body);
            const answer = await response.text();

            expect([path, response.status]).toEqual([path, 400]);
            expect(JSON.parse(answer).error.code).toBe('VALIDATION_ERROR');
            expect(answer).not.toContain(SECRET);
        }

        expect(cases).toHaveLength(7);
        expect(await stored()).toEqual({ messages: [], templates: [] });
        expect(provider).not.toHaveBeenCalled();
        // The spy sees the requests, and none of their text.
        expect(lines.join('\n')).toContain('direct-emails');
        expect(lines.filter((line) => line.includes(SECRET))).toEqual([]);
    });

    it('still writes and sends the same emails with an emoji', async () => {
        for (const [path, valid] of Object.entries(routes)) {
            const response = await post(path, { ...valid(), bodyJson: doc('Hola \u{1F600}') });
            expect(response.status).toBeLessThan(300);
        }

        const { messages, templates } = await stored();
        expect([messages.length, templates.length]).toEqual([1, 1]);
        expect(provider).toHaveBeenCalledTimes(2);
    });
});
