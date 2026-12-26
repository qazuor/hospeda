/**
 * HOS-3274: a failed write of a proposal must not put the recipient's name,
 * email or the amount in the logs or in the rethrown error, and neither must a
 * successful one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbClient from '../../../src/client';
import { CommercialProposalModel } from '../../../src/models/commercial-proposal/commercial-proposal.model';
import { CommercialProposalDocumentModel } from '../../../src/models/commercial-proposal/commercial-proposal-document.model';
import {
    CommercialProposalVersionModel,
    type NewCommercialProposalDraft
} from '../../../src/models/commercial-proposal/commercial-proposal-version.model';
import { DbError } from '../../../src/utils/error';
import * as dbLogger from '../../../src/utils/logger';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn(),
    dbLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));

const PERSONAL = ['Ana Perez', 'ana.perez@example.com', '987654321', 'secret note'];
const ID = '11111111-1111-4111-8111-111111111111';

const draft: NewCommercialProposalDraft = {
    proposalId: ID,
    versionNumber: 1,
    createdBy: ID,
    locale: 'es',
    recipientName: 'Ana Perez',
    recipientEmail: 'ana.perez@example.com',
    content: { schemaVersion: 1, lines: [], items: ['secret note'] },
    amountMinor: 987654321,
    cycle: 'monthly',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditionsText: 'Conditions'
};

/** What Drizzle throws: the statement and bound values in the message, SQLSTATE on `cause`. */
function driverError(): Error {
    const cause = Object.assign(new Error(PERSONAL.join(' ')), { code: '23514' });
    return Object.assign(new Error(`Failed query\nparams: ${PERSONAL.join(',')}`), { cause });
}

/** A drizzle client whose every query chain rejects with {@link driverError}. */
function failingDb(): never {
    const chain: unknown = new Proxy(() => {}, {
        get: (_target, property) =>
            property === 'then'
                ? (_resolve: unknown, reject: (error: Error) => void) => reject(driverError())
                : chain,
        apply: () => chain
    });
    return chain as never;
}

const everythingLogged = () =>
    JSON.stringify([
        vi.mocked(dbLogger.logQuery).mock.calls,
        vi.mocked(dbLogger.logError).mock.calls,
        vi.mocked(dbLogger.logError).mock.calls.map(([, , , error]) => [error.message, error.stack])
    ]);

const proposals = new CommercialProposalModel();
const versions = new CommercialProposalVersionModel();
const documents = new CommercialProposalDocumentModel();

const writes: Array<[string, () => Promise<unknown>]> = [
    ['insertDraft', () => versions.insertDraft({ values: draft })],
    ['updateDraft', () => versions.updateDraft({ id: ID, values: draft })],
    [
        'setOutcome',
        () =>
            proposals.setOutcome({
                id: ID,
                values: {
                    outcome: 'ACCEPTED',
                    outcomeVersionId: ID,
                    outcomeNote: 'secret note',
                    outcomeAt: new Date(),
                    outcomeBy: ID
                }
            })
    ],
    [
        'insertDocument',
        () =>
            documents.insertDocument({
                values: {
                    versionId: ID,
                    pdf: Buffer.from('Ana Perez'),
                    sha256: 'a'.repeat(64),
                    byteSize: 9
                }
            })
    ]
];

describe('commercial proposal models keep personal data out of the logs (HOS-3274)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.restoreAllMocks();
    });

    it.each(writes)('%s: a failed write logs ids and the SQLSTATE only', async (method, write) => {
        vi.spyOn(dbClient, 'getDb').mockReturnValue(failingDb());

        const failure = await write().catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(DbError);
        const { message, cause, params, stack } = failure as DbError;
        expect(message).toBe('database operation failed (SQLSTATE 23514)');
        const thrown = JSON.stringify([message, params, (cause as Error).message, stack]);
        expect(dbLogger.logError).toHaveBeenCalledWith(
            expect.any(String),
            method,
            expect.anything(),
            expect.any(Error)
        );
        for (const value of PERSONAL) {
            expect(everythingLogged()).not.toContain(value);
            expect(thrown).not.toContain(value);
        }
    });

    it('a successful write logs no row value either', async () => {
        const row = { id: ID, ...draft };
        vi.spyOn(dbClient, 'getDb').mockReturnValue({
            insert: () => ({
                values: () => ({ onConflictDoNothing: () => ({ returning: async () => [row] }) })
            })
        } as never);

        const result = await versions.insertDraft({ values: draft });

        expect(result).toEqual({ inserted: true, version: row });
        expect(dbLogger.logQuery).toHaveBeenCalled();
        for (const value of PERSONAL) {
            expect(everythingLogged()).not.toContain(value);
        }
    });
});
