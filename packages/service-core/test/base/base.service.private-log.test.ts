/**
 * What `runWithLoggingAndValidation` writes to the log of a sensitive operation:
 * `privateLogInput`, never the input nor the result.
 */

import { RoleEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BaseService } from '../../src/base/base.service';
import type { Actor } from '../../src/types';
import { setLogger } from '../../src/utils/logging';
import { serviceLogger } from '../../src/utils/service-logger';
import { createLoggerMock } from '../utils/modelMockFactory';
import '../setupTest';

const actor: Actor = { id: 'actor-1', roles: [RoleEnum.USER], permissions: [] };

class NoteService extends BaseService {
    constructor() {
        super({ logger: createLoggerMock() }, 'Note');
    }

    save(input: {
        note: string;
        privateLogInput?: Readonly<Record<string, unknown>>;
        logOutput?: (result: { stored: string }) => unknown;
        fails?: boolean;
    }) {
        return this.runWithLoggingAndValidation({
            methodName: 'save',
            input: { actor, note: input.note },
            schema: z.object({ note: z.string() }),
            privateLogInput: input.privateLogInput,
            logOutput: input.logOutput,
            execute: async ({ note }) => {
                if (input.fails) throw new Error(`insert failed: ${note}`);
                return { stored: note };
            }
        });
    }
}

describe('BaseService: log of a sensitive operation', () => {
    let logger: ReturnType<typeof createLoggerMock>;
    const logged = () =>
        JSON.stringify(
            [logger.debug, logger.info, logger.warn, logger.error].map(
                (method) => (method as unknown as { mock: { calls: unknown[] } }).mock.calls
            )
        );

    beforeEach(() => {
        logger = createLoggerMock();
        setLogger(logger);
    });
    afterEach(() => setLogger(serviceLogger));

    it('leaves the input and the result out, and returns the result whole', async () => {
        const result = await new NoteService().save({
            note: 'Guest Jane Roe',
            privateLogInput: { units: 2 }
        });

        expect(result.data).toEqual({ stored: 'Guest Jane Roe' });
        expect(logged()).toContain('Completed Note.save');
        expect(logged()).toContain('units');
        expect(logged()).not.toContain('Jane Roe');
    });

    it('logs what the operation declares safe of its result', async () => {
        await new NoteService().save({
            note: 'Guest Jane Roe',
            privateLogInput: { units: 2 },
            logOutput: ({ stored }) => ({ letters: stored.length })
        });

        expect(logged()).toContain('letters');
        expect(logged()).not.toContain('Jane Roe');
    });

    it('leaves the private text out of a failure too', async () => {
        await new NoteService().save({
            note: 'Guest Jane Roe',
            privateLogInput: { units: 2 },
            fails: true
        });

        expect(logged()).toContain('Note.save');
        expect(logged()).not.toContain('Jane Roe');
    });

    it('still logs the result of an ordinary operation', async () => {
        await new NoteService().save({ note: 'plain' });

        expect(logged()).toContain('stored');
    });
});
