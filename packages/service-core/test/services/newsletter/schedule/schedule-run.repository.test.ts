import { newsletterCampaigns, newsletterScheduleRuns } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import { resolveRun } from '../../../../src/services/newsletter/schedule/schedule-run.engine.js';
import { commitRun } from '../../../../src/services/newsletter/schedule/schedule-run.repository.js';
import { now, runFixture } from './run.fixtures.js';

const { transaction } = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock('../../../../src/utils/transaction.js', () => ({ withServiceTransaction: transaction }));

describe('commitRun', () => {
    it.each([true, false])('writes drafts only when the claimed CAS succeeds (%s)', async (won) => {
        const tx = {
            insert: vi.fn(() => ({
                values: vi.fn(() => ({ returning: async () => [{ id: 'draft' }] }))
            })),
            update: vi.fn(() => ({
                set: () => ({
                    where: () => ({ returning: async () => (won ? [{ id: 'run' }] : []) })
                })
            }))
        };
        transaction.mockImplementation(async (run) => run({ tx }));
        const plan = await resolveRun(runFixture().input);

        const committed = await commitRun({ plan, runId: 'run', now });

        expect(tx.update).toHaveBeenCalledExactlyOnceWith(newsletterScheduleRuns);
        expect(committed.status).toBe(won ? 'generated' : 'lost');
        expect(tx.insert).toHaveBeenCalledTimes(won ? 2 : 0);
        if (won) expect(tx.insert).toHaveBeenCalledWith(newsletterCampaigns);
    });
});
