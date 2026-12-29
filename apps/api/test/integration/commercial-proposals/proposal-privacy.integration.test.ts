/**
 * HOS-3297: no log line of the module holds the customer's data, the amount, a
 * note or a message, on a whole cycle and when the database refuses a write
 * (spec section 17). The provider is replaced; everything else is the real
 * wiring, at the most verbose log level.
 */
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { directEmailRecipients, eq, getDb, sql } from '@repo/db';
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
import {
    createProposalApp,
    draftBody,
    PROPOSAL_PERMISSIONS,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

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

/** Values found nowhere else, so a hit is a leak. */
const SECRET = {
    name: 'Zenobia Quetzal',
    company: 'Cabañas Xilofón',
    email: 'zenobia.quetzal@example.test',
    item: 'Alta con drones violetas',
    amount: 738_291_467,
    note: 'Pidió llamarla los jueves',
    subject: 'Asunto turquesa',
    message: 'Mensaje escarlata',
    provider: 'Provider refused the mailbox'
};
/** What a leaked line would hold; an address is searched by its local part. */
const NEEDLES = [
    'Zenobia',
    'Quetzal',
    'zenobia.quetzal',
    'Xilofón',
    'drones violetas',
    '738291467',
    '7.382.914',
    '7,382,914',
    'jueves',
    'turquesa',
    'escarlata',
    'refused the mailbox'
];

const lines: string[] = [];
const record = (...values: unknown[]) => {
    lines.push(
        values.map((value) => inspect(value, { depth: null, maxStringLength: null })).join(' ')
    );
};

describe('commercial proposal logs', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        vi.stubEnv('HOSPEDA_EMAIL_API_KEY', randomUUID());
        vi.stubEnv('HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST', '');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    beforeEach(() => {
        lines.length = 0;
        // Everything is printed, whole.
        configureLogger({
            LEVEL: LogLevel.DEBUG,
            TRUNCATE_LONG_TEXT: false,
            EXPAND_OBJECT_LEVELS: -1
        });
        for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(console, method).mockImplementation(record);
        }
        // The entries the database sink would store.
        registerHook('proposal-privacy', (entry: LogEntry) => record(entry));
    });
    afterEach(() => {
        unregisterHook('proposal-privacy');
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        resetLoggerConfig();
    });
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const request = (method: string, path: string, body?: unknown) =>
        app.request(`${proposalsPath}${path}`, {
            method,
            headers: proposalHeaders({
                id: staffId,
                permissions: [...PROPOSAL_PERMISSIONS, PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
    const call = async (method: string, path: string, body?: unknown) => {
        const response = await request(method, path, body);
        expect(response.status).toBeLessThan(300);
        return response;
    };
    const draft = () =>
        draftBody(catalog.planVersionId, {
            recipientName: SECRET.name,
            recipientEmail: SECRET.email,
            recipientCompany: SECRET.company,
            items: [SECRET.item],
            amountMinor: SECRET.amount
        });
    const createIssued = async (): Promise<string> => {
        const { data } = await (await call('POST', '', draft())).json();
        await call('POST', `/${data.id}/issue`, { expectedUpdatedAt: data.updatedAt });
        return data.id;
    };
    const email = () => ({
        subject: SECRET.subject,
        bodyJson: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: SECRET.message }] }]
        }
    });

    /** The lines that hold a private value, cut to what identifies them. */
    const leaks = (needles: readonly string[] = NEEDLES) =>
        lines.flatMap((line) =>
            needles
                .filter((needle) => line.toLowerCase().includes(needle.toLowerCase()))
                .map((needle) => {
                    const at = line.toLowerCase().indexOf(needle.toLowerCase());
                    return `${needle}: ${line.slice(Math.max(0, at - 160), at + 60)}`;
                })
        );

    /** Refuses one write; the detail Postgres answers quotes the whole row. */
    const refusing = async (
        table: 'commercial_proposal' | 'commercial_proposal_version',
        condition: string,
        run: () => Promise<void>
    ) => {
        const db = getDb();
        await db.execute(
            sql.raw(
                `ALTER TABLE ${table} ADD CONSTRAINT tmp_hos3297 CHECK (${condition}) NOT VALID`
            )
        );
        try {
            await run();
        } finally {
            await db.execute(sql.raw(`ALTER TABLE ${table} DROP CONSTRAINT tmp_hos3297`));
        }
    };

    it('holds no private value over a whole cycle', async () => {
        const answers = [
            () => new Response(JSON.stringify({ messageId: '<ok@brevo>' }), { status: 201 }),
            () => new Response(JSON.stringify({ message: SECRET.provider }), { status: 400 })
        ];
        vi.stubGlobal('fetch', async () => (answers.shift() as () => Response)());

        const created = await (await call('POST', '', draft())).json();
        const { id } = created.data;
        const saved = await (
            await call('PUT', `/${id}/draft`, {
                ...draft(),
                expectedUpdatedAt: created.data.updatedAt
            })
        ).json();
        await call('GET', `/${id}/versions/1/pdf`);
        await call('POST', `/${id}/issue`, { expectedUpdatedAt: saved.data.updatedAt });
        await call('GET', `/${id}/versions/1/pdf`);
        await call('GET', `/${id}`);
        const found = await (await call('GET', '?q=Zenobia')).json();
        expect(JSON.stringify(found.data)).toContain(id);
        await call('POST', `/${id}/versions/1/email-preview`, email());
        const statuses: string[] = [];
        for (const to of [SECRET.email, SECRET.email]) {
            const sent = await call('POST', `/${id}/versions/1/send`, {
                ...email(),
                to,
                idempotencyKey: randomUUID()
            });
            statuses.push((await sent.json()).data.status);
        }
        expect(statuses).toEqual(['sent', 'failed']);
        await call('POST', `/${id}/outcome`, {
            versionNumber: 1,
            outcome: 'ACCEPTED',
            note: SECRET.note
        });
        await call('GET', `/${id}/conversion`);
        await call('DELETE', `/${id}/outcome`);
        await call('POST', `/${id}/versions`);
        await call('DELETE', `/${id}/draft`);

        // The spy sees every level, and the operations did log.
        const log = lines.join('\n');
        expect(log).toContain(id);
        expect(log).toMatch(/DEBUG/i);
        const recipients = await getDb()
            .select({ token: directEmailRecipients.optOutToken })
            .from(directEmailRecipients)
            .where(eq(directEmailRecipients.email, SECRET.email));
        const tokens = recipients.flatMap(({ token }) => (token ? [token] : []));
        expect(tokens).toHaveLength(2);
        expect(leaks([...NEEDLES, ...tokens])).toEqual([]);
    });

    it('holds no private value when the insert of the version is refused', async () => {
        await refusing(
            'commercial_proposal_version',
            `recipient_name <> '${SECRET.name}'`,
            async () => {
                const response = await request('POST', '', draft());

                expect(response.status).toBe(500);
                const answer = await response.text();
                for (const needle of NEEDLES) expect(answer).not.toContain(needle);
            }
        );

        expect(lines.length).toBeGreaterThan(0);
        expect(leaks()).toEqual([]);
    });

    it('holds no private value when the write of the answer is refused', async () => {
        const id = await createIssued();
        lines.length = 0;

        await refusing('commercial_proposal', `outcome IS DISTINCT FROM 'REJECTED'`, async () => {
            const response = await request('POST', `/${id}/outcome`, {
                versionNumber: 1,
                outcome: 'REJECTED',
                note: SECRET.note
            });

            expect(response.status).toBe(500);
            expect(await response.text()).not.toContain('jueves');
        });

        expect(lines.length).toBeGreaterThan(0);
        expect(leaks()).toEqual([]);
    });
});
