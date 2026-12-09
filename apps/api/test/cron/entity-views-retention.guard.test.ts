/**
 * @file entity-views-retention.guard.test.ts
 * @description HOS-2371 AC-14: the purge cron and `EntityViewService` share ONE
 * retention constant. Two copies drifted once (95 vs 120), which made
 * the purge horizon (120) and the read-side retention check disagree, so a read
 * could ask for days already deleted, or refuse days still kept.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENTITY_VIEWS_RETENTION_DAYS } from '@repo/service-core';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

const DECLARATION = /\bconst\s+ENTITY_VIEWS_RETENTION_DAYS\b/g;

describe('HOS-2371 AC-14 entity_views retention is a single constant', () => {
    it('is the value the purge cron has always deleted at', () => {
        // Arrange / Act / Assert
        expect(ENTITY_VIEWS_RETENTION_DAYS).toBe(120);
    });

    it('is declared only in EntityViewService, exported', () => {
        // Arrange
        const service = read('packages/service-core/src/services/entityView/entityView.service.ts');
        const cron = read('apps/api/src/cron/jobs/entity-views-purge.job.ts');

        // Act
        const inService = service.match(DECLARATION) ?? [];
        const inCron = cron.match(DECLARATION) ?? [];

        // Assert
        expect(inService).toHaveLength(1);
        expect(service).toMatch(/export const ENTITY_VIEWS_RETENTION_DAYS = 120;/);
        expect(inCron).toHaveLength(0);
    });

    it('is imported by the purge cron from @repo/service-core', () => {
        // Arrange
        const cron = read('apps/api/src/cron/jobs/entity-views-purge.job.ts');

        // Act / Assert
        expect(cron).toMatch(
            /import\s*\{[^}]*\bENTITY_VIEWS_RETENTION_DAYS\b[^}]*\}\s*from\s*'@repo\/service-core'/
        );
    });

    it('has no renamed numeric retention constant left in the purge cron', () => {
        // Arrange: any const whose name mentions retention/TTL and is a bare number.
        const cron = read('apps/api/src/cron/jobs/entity-views-purge.job.ts');
        const numericRetention =
            /\bconst\s+\w*(?:RETENTION|TTL|HORIZON)\w*\s*(?::\s*number\s*)?=\s*[\d_]+\s*;/gi;

        // Act / Assert
        expect(cron.match(numericRetention) ?? []).toEqual([]);
        // Every purge call takes its days from the shared constant, never a literal.
        expect(cron).not.toMatch(/purgeOlderThan\(\s*\{\s*days:\s*\d/);
    });

    it('is not redeclared anywhere else that reads entity_views', () => {
        // Arrange
        const rollup = read('apps/api/src/cron/jobs/view-monthly-rollup.job.ts');

        // Act / Assert
        expect(rollup.match(DECLARATION) ?? []).toHaveLength(0);
    });
});
