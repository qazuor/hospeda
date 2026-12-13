/**
 * HOS-2780: a failed `integration_client` query never logs or rethrows the bound
 * params or the failing row, which carry the API key hash and the encrypted signing
 * secret. The SQLSTATE and constraint survive, because callers branch on them.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/logger.ts', () => ({ logError: vi.fn() }));

import {
    failIntegrationModel,
    redactIntegrationModelError
} from '../../src/models/integration/integration-model-error.ts';
import { DbError } from '../../src/utils/error.ts';
import { logError } from '../../src/utils/logger.ts';

const HASH = 'a1b2c3d4e5f6deadbeefhash';
const CIPHER = 'c2VjcmV0LWNpcGhlcnRleHQ=';

function driverError(): Error {
    return new Error(
        `Failed query: insert into "integration_client" params: crm,${HASH},${CIPHER}`,
        {
            cause: {
                code: '23505',
                constraint: 'integration_client_slug_unique',
                table: 'integration_client',
                detail: `Failing row contains (crm, ${HASH}, ${CIPHER})`,
                message: `duplicate key ... ${HASH}`
            }
        }
    );
}

describe('integration model error redaction', () => {
    it('keeps the SQLSTATE and constraint and drops every value', () => {
        // Act
        const redacted = redactIntegrationModelError({
            entity: 'integrationClient',
            method: 'insert',
            error: driverError()
        });

        // Assert
        expect(redacted.message).toBe('integrationClient.insert failed (SQLSTATE 23505)');
        expect(redacted.cause).toEqual({
            code: '23505',
            constraint: 'integration_client_slug_unique',
            table: 'integration_client'
        });
        const serialized = JSON.stringify({ message: redacted.message, cause: redacted.cause });
        expect(serialized).not.toContain(HASH);
        expect(serialized).not.toContain(CIPHER);
    });

    it('logs and throws only the redacted error when asked to redact', () => {
        // Act
        let thrown: unknown;
        try {
            failIntegrationModel({
                entity: 'integrationClient',
                method: 'insert',
                context: { slug: 'crm' },
                error: driverError(),
                redact: true
            });
        } catch (error) {
            thrown = error;
        }

        // Assert
        expect(thrown).toBeInstanceOf(DbError);
        const dbError = thrown as DbError;
        expect(dbError.message).not.toContain(HASH);
        expect(String((dbError.cause as Error).message)).not.toContain(CIPHER);
        const logged = vi.mocked(logError).mock.calls.at(-1);
        expect(logged?.[3]).toBeInstanceOf(Error);
        expect((logged?.[3] as Error).message).not.toContain(HASH);
        expect(JSON.stringify((logged?.[3] as Error).cause)).not.toContain(CIPHER);
    });

    it('is used, redacted, by every failure path of the client model', () => {
        // Arrange
        const source = readFileSync(
            new URL('../../src/models/integration/integration-client.model.ts', import.meta.url),
            'utf8'
        );
        const calls = source.split('failIntegrationModel({').slice(1);

        // Assert
        expect(calls.length).toBeGreaterThanOrEqual(8);
        for (const call of calls) {
            expect(call.slice(0, call.indexOf('});'))).toContain('redact: true');
        }
    });
});
