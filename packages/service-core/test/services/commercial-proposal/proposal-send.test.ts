/**
 * HOS-3318: sending the latest issued version emails its stored PDF, with fake
 * ports and in-memory models. It checks the refusal order, replays a repeated
 * key even when the proposal expired, never re-renders, verifies the stored
 * hash, and holds no transaction open while the provider is called.
 */
import { createHash } from 'node:crypto';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { ServiceError } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const VERSION = '00000000-0000-4000-8000-0000000000c1';
const NOW = new Date('2026-03-17T02:30:00.000Z');

/** `hoisted` so the mock factory (hoisted above the module body) can read it. */
const tx = vi.hoisted(() => ({ open: false, opened: 0 }));

vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    return {
        ...original,
        withTransaction: async (
            callback: (client: unknown) => Promise<unknown>,
            existingTx?: unknown
        ) => {
            if (existingTx) return callback(existingTx);
            // No real database: run the callback and close the "transaction"
            // before the promise resolves, as a short transaction would.
            tx.open = true;
            tx.opened += 1;
            try {
                return await callback({ marker: 'short transaction' });
            } finally {
                tx.open = false;
            }
        }
    };
});

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE],
    name: 'Laura Vega',
    email: 'laura@hospeda.com.ar'
};

afterEach(() => {
    setLogger(serviceLogger);
});

const forbidden: Actor = { id: STAFF, roles: [RoleEnum.ADMIN], permissions: [] };

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x0a, 0x01]);
const SHA256 = createHash('sha256').update(PDF).digest('hex');

/** A TipTap body whose `type` is the literal `doc`, as the schema requires. */
const BODY = {
    type: 'doc' as const,
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
};

/** The fields `sendProposal` reads off a version. */
function versionRow(
    overrides: Partial<{
        readonly id: string;
        readonly versionNumber: number;
        readonly status: 'DRAFT' | 'ISSUED';
        readonly locale: 'es' | 'en' | 'pt';
        readonly validUntil: string | null;
    }> = {}
) {
    return {
        id: VERSION,
        proposalId: PROPOSAL,
        versionNumber: 1,
        status: 'ISSUED' as const,
        locale: 'es' as const,
        validUntil: '2026-04-30',
        ...overrides
    };
}

interface World {
    readonly proposal?: { erasedAt: Date | null; number: number; agreementId?: string } | null;
    readonly version?: ReturnType<typeof versionRow> | null;
    readonly latest?: ReturnType<typeof versionRow> | null;
    /** What the lock finds, when it changed since the first read. */
    readonly locked?: {
        readonly erased?: boolean;
        readonly latest?: ReturnType<typeof versionRow>;
    };
    /** Successive readings of the clock; the last one repeats. */
    readonly clock?: readonly Date[];
    readonly replay?: { status: 'sent' | 'failed'; error: string | null } | null;
    readonly replayThrows?: boolean;
    readonly without?: 'proposalMailer' | 'fileName';
    readonly document?: { pdf: Uint8Array; sha256: string } | null;
    readonly sendResult?: { status: 'sent' | 'failed'; error: string | null };
}

function world(options: World = {}) {
    const proposal =
        options.proposal === undefined
            ? { id: PROPOSAL, number: 7, erasedAt: null }
            : options.proposal;
    const proposalRow = proposal ? { id: PROPOSAL, ...proposal } : null;
    const version = options.version === undefined ? versionRow() : options.version;
    const latest = options.latest === undefined ? version : options.latest;

    const proposalModel = {
        findById: vi.fn(async ({ id }: { id: string }) => (id === PROPOSAL ? proposalRow : null)),
        lockById: vi.fn(async ({ id }: { id: string }) =>
            id === PROPOSAL && proposalRow
                ? { ...proposalRow, ...(options.locked?.erased ? { erasedAt: NOW } : {}) }
                : null
        ),
        touchActivity: vi.fn(async (_input: unknown) => true)
    };
    const versionModel = {
        findByNumber: vi.fn(async ({ versionNumber }: { versionNumber: number }) =>
            version && version.versionNumber === versionNumber ? version : null
        ),
        findLatestIssued: vi.fn(async (query: { readonly tx?: unknown }) =>
            query.tx ? (options.locked?.latest ?? latest) : latest
        )
    };
    const documentModel = {
        findByVersionId: vi.fn(async (_input: unknown) =>
            options.document === undefined
                ? { versionId: VERSION, pdf: PDF, sha256: SHA256, byteSize: PDF.byteLength }
                : options.document
        )
    };
    const mailer = {
        findReplay: vi.fn(async () => {
            if (options.replayThrows) {
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'Commercial proposal request refused: PROPOSAL_SEND_KEY_CONFLICT',
                    undefined,
                    COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_SEND_KEY_CONFLICT
                );
            }
            return options.replay ?? null;
        }),
        send: vi.fn(async () => {
            // The provider must never run while the short transaction is open.
            expect(tx.open).toBe(false);
            return options.sendResult ?? { status: 'sent', error: null };
        })
    };
    const fileName = {
        buildFileName: vi.fn(() => 'hospeda-propuesta-0007-v1.pdf')
    };
    const render = vi.fn(async () => PDF);
    const instants = [...(options.clock ?? [NOW])];
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: {
                readCatalog: vi.fn(async () => ({})),
                readPlanVersion: vi.fn()
            } as never,
            labelResolver: {} as never,
            settingsReader: { getProposalDefaults: vi.fn(async () => ({})) } as never,
            clock: () => (instants.length > 1 ? instants.shift() : instants[0]) as Date,
            ...(options.without === 'proposalMailer' ? {} : { proposalMailer: mailer as never }),
            ...(options.without === 'fileName' ? {} : { fileName: fileName as never }),
            renderer: { render } as never,
            proposalModel: proposalModel as never,
            versionModel: versionModel as never,
            documentModel: documentModel as never
        }
    );
    return { service, proposalModel, versionModel, documentModel, mailer, fileName, render };
}

const input = (overrides: Record<string, unknown> = {}) => ({
    actor,
    id: PROPOSAL,
    versionNumber: 1,
    to: 'ana@example.com',
    subject: 'Propuesta comercial',
    bodyJson: BODY,
    idempotencyKey: '00000000-0000-4000-8000-0000000000d1',
    ...overrides
});

describe('CommercialProposalService.send', () => {
    it('sends the stored bytes, never re-rendering, with the built file name and the session sender', async () => {
        const { service, mailer, fileName, render, documentModel, proposalModel } = world();

        const result = await service.send(input());

        expect(result.data).toEqual({ status: 'sent', error: null });
        // The stored bytes were read and verified, the renderer never ran.
        expect(documentModel.findByVersionId).toHaveBeenCalledExactlyOnceWith({
            versionId: VERSION,
            tx: { marker: 'short transaction' }
        });
        expect(render).not.toHaveBeenCalled();
        // The session's actor carries the From name and the reply-to.
        expect(mailer.send).toHaveBeenCalledExactlyOnceWith({
            actor,
            to: 'ana@example.com',
            subject: 'Propuesta comercial',
            bodyJson: BODY,
            locale: 'es',
            attachment: {
                filename: 'hospeda-propuesta-0007-v1.pdf',
                content: PDF,
                contentType: 'application/pdf'
            },
            idempotencyKey: '00000000-0000-4000-8000-0000000000d1',
            versionId: VERSION
        });
        expect(fileName.buildFileName).toHaveBeenCalledExactlyOnceWith({
            locale: 'es',
            number: 7,
            versionNumber: 1
        });
        // Sending counts as activity, written inside the short transaction.
        expect(proposalModel.touchActivity).toHaveBeenCalledExactlyOnceWith({
            id: PROPOSAL,
            at: NOW,
            tx: { marker: 'short transaction' }
        });
    });

    it.each([
        'es',
        'en',
        'pt'
    ] as const)('sends in the language of the version (%s)', async (locale) => {
        const { service, mailer, fileName } = world({ version: versionRow({ locale }) });

        await service.send(input());

        expect(mailer.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ locale }));
        expect(fileName.buildFileName).toHaveBeenCalledExactlyOnceWith({
            locale,
            number: 7,
            versionNumber: 1
        });
    });

    it('writes the activity before calling the provider, and never holds the transaction open', async () => {
        const { service, proposalModel, mailer } = world();

        await service.send(input());

        expect(proposalModel.touchActivity).toHaveBeenCalledBefore(mailer.send);
    });

    it('lets an open draft coexist with the latest issued version it sends', async () => {
        const { service, versionModel, mailer } = world({
            version: versionRow({ versionNumber: 1, status: 'ISSUED' }),
            latest: versionRow({ versionNumber: 1, status: 'ISSUED' })
        });
        // A draft (version 2) exists but is not issued: sending version 1 works.
        versionModel.findByNumber.mockImplementation(async ({ versionNumber }) =>
            versionNumber === 1
                ? versionRow({ versionNumber: 1, status: 'ISSUED' })
                : versionRow({ versionNumber: 2, status: 'DRAFT', validUntil: null })
        );

        const result = await service.send(input());

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(mailer.send).toHaveBeenCalledOnce();
    });

    it('replays a repeated key even when the proposal expired in between (AC-3.2)', async () => {
        const { service, documentModel, mailer, versionModel } = world({
            replay: { status: 'sent', error: null },
            version: versionRow({ validUntil: '2026-03-01' }) // long past NOW
        });

        const result = await service.send(input());

        expect(result.data).toEqual({ status: 'sent', error: null });
        // No state check, no read of the PDF, no send.
        expect(documentModel.findByVersionId).not.toHaveBeenCalled();
        expect(mailer.send).not.toHaveBeenCalled();
        expect(versionModel.findLatestIssued).not.toHaveBeenCalled();
        expect(mailer.findReplay).toHaveBeenCalledExactlyOnceWith({
            idempotencyKey: '00000000-0000-4000-8000-0000000000d1',
            actorId: STAFF,
            versionId: VERSION,
            to: 'ana@example.com',
            subject: 'Propuesta comercial',
            bodyJson: BODY
        });
    });

    it('replays a repeated key for an admin whose account lost its email', async () => {
        const { service } = world({ replay: { status: 'sent', error: null } });

        const result = await service.send(input({ actor: { ...actor, email: undefined } }));

        expect(result.data).toEqual({ status: 'sent', error: null });
    });

    it('propagates a key conflict before any state check (AC-3.2)', async () => {
        const { service, mailer, versionModel } = world({ replayThrows: true });

        const result = await service.send(input());

        expect(result.error?.reason).toBe('PROPOSAL_SEND_KEY_CONFLICT');
        expect(mailer.send).not.toHaveBeenCalled();
        expect(versionModel.findLatestIssued).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown proposal', { proposal: null }, 'PROPOSAL_NOT_FOUND'],
        ['an erased proposal', { proposal: { erasedAt: NOW, number: 7 } }, 'PROPOSAL_ERASED'],
        ['an unknown version', { version: null }, 'PROPOSAL_NOT_FOUND'],
        [
            'a draft',
            { version: versionRow({ status: 'DRAFT', validUntil: null }) },
            'PROPOSAL_NOT_ISSUED'
        ],
        [
            'a version that is not the latest issued',
            { latest: versionRow({ versionNumber: 2 }) },
            'PROPOSAL_NOT_LATEST_VERSION'
        ],
        [
            'an expired version',
            { version: versionRow({ validUntil: '2026-03-01' }) },
            'PROPOSAL_EXPIRED'
        ]
    ] as const)('refuses %s', async (_name, state, reason) => {
        const { service, mailer } = world(state);
        const opened = tx.opened;

        const result = await service.send(input());

        expect(result.error?.reason).toBe(reason);
        expect(mailer.send).not.toHaveBeenCalled();
        // Refused on the first read, before taking any lock.
        expect(tx.opened).toBe(opened);
    });

    it.each([
        ['was erased', { locked: { erased: true } }, 'PROPOSAL_ERASED'],
        [
            'got a newer issued version',
            { locked: { latest: versionRow({ versionNumber: 2 }) } },
            'PROPOSAL_NOT_LATEST_VERSION'
        ],
        [
            'expired while it waited for the lock',
            {
                version: versionRow({ validUntil: '2026-03-16' }),
                clock: [NOW, new Date('2026-03-17T03:00:00.000Z')]
            },
            'PROPOSAL_EXPIRED'
        ]
    ] as const)('checks again under the lock: a proposal that %s sends nothing (AC-7.7)', async (_name, state, reason) => {
        const { service, mailer, proposalModel } = world(state);

        const result = await service.send(input());

        expect(result.error?.reason).toBe(reason);
        expect(proposalModel.touchActivity).not.toHaveBeenCalled();
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('still sends a converted proposal: only new versions and answers are closed', async () => {
        const { service } = world({
            proposal: { erasedAt: null, number: 7, agreementId: VERSION }
        });

        expect((await service.send(input())).data?.status).toBe('sent');
    });

    it('sends on the last valid day', async () => {
        const { service } = world({ version: versionRow({ validUntil: '2026-03-16' }) });

        expect((await service.send(input())).data?.status).toBe('sent');
    });

    it.each([
        ['proposalMailer', 'DIRECT_EMAIL_NOT_CONFIGURED', 'SERVICE_UNAVAILABLE'],
        ['fileName', undefined, 'INTERNAL_ERROR']
    ] as const)('refuses without its %s port', async (port, reason, code) => {
        const { service, proposalModel } = world({ without: port });

        const result = await service.send(input());

        expect(result.error).toMatchObject({ code });
        expect(result.error?.reason).toBe(reason);
        expect(proposalModel.touchActivity).not.toHaveBeenCalled();
    });

    it.each([
        ['a line break', 'Asunto\nBcc: x@example.com'],
        ['a control character', 'Asunto\u0007']
    ])('refuses a subject with %s', async (_name, subject) => {
        const { service, mailer } = world();

        const result = await service.send(input({ subject }));

        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(mailer.findReplay).not.toHaveBeenCalled();
    });

    it('never logs the subject, the message, the address or the provider text', async () => {
        const logged: unknown[] = [];
        setLogger(
            new Proxy(serviceLogger, {
                get:
                    () =>
                    (...args: unknown[]) =>
                        logged.push(args)
            })
        );
        const { service } = world({
            sendResult: { status: 'failed', error: 'mailbox of Zulema is full' }
        });

        const result = await service.send(input({ subject: 'Asunto Secreto' }));

        const text = JSON.stringify(logged);
        expect(result.data?.error).toBe('mailbox of Zulema is full');
        expect(text).toContain(PROPOSAL);
        for (const secret of ['Asunto Secreto', 'Hola', 'ana@', 'Zulema']) {
            expect(text).not.toContain(secret);
        }
    });

    it('asks the permission before reading', async () => {
        const { service, proposalModel } = world();

        const result = await service.send({ ...input(), actor: forbidden });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(proposalModel.findById).not.toHaveBeenCalled();
    });

    it('refuses a sending admin with no email, before the state checks', async () => {
        const { service, versionModel } = world();

        const result = await service.send({
            ...input(),
            actor: { ...actor, email: undefined }
        });

        expect(result.error?.reason).toBe('DIRECT_EMAIL_SENDER_EMAIL_MISSING');
        expect(versionModel.findLatestIssued).not.toHaveBeenCalled();
    });

    it('refuses a version whose stored PDF is missing, without sending', async () => {
        const { service, mailer } = world({ document: null });

        const result = await service.send(input());

        expect(result.error).toMatchObject({
            code: 'INTERNAL_ERROR',
            message: 'Stored proposal PDF does not match its recorded hash'
        });
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('refuses a stored PDF whose bytes no longer match their hash, without sending', async () => {
        const { service, mailer, render } = world({
            document: { pdf: new Uint8Array([0xff, 0x00]), sha256: SHA256 }
        });

        const result = await service.send(input());

        expect(result.error).toMatchObject({
            code: 'INTERNAL_ERROR',
            message: 'Stored proposal PDF does not match its recorded hash'
        });
        expect(render).not.toHaveBeenCalled();
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('passes the mailer result through', async () => {
        const { service } = world({ sendResult: { status: 'failed', error: 'provider down' } });

        const result = await service.send(input());

        expect(result.data).toEqual({ status: 'failed', error: 'provider down' });
    });
});
