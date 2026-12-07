import { describe, expect, it } from 'vitest';
import { parseIntegrationBackfillArgs } from '../../../src/services/integration/integration-backfill.args';

describe('parseIntegrationBackfillArgs', () => {
    it.each([
        [['--client=crm'], { clientSlug: 'crm', dryRun: false }],
        [['--client=crm-ar', '--dry-run'], { clientSlug: 'crm-ar', dryRun: true }],
        [['--', '--dry-run', '--client=crm'], { clientSlug: 'crm', dryRun: true }]
    ])('accepts %j', (argv, expected) => {
        // Act
        const result = parseIntegrationBackfillArgs({ argv });

        // Assert
        expect(result).toEqual({ ok: true, value: expected });
    });

    it.each([
        [[], 'Missing --client'],
        [['--dry-run'], 'Missing --client'],
        [['--client=Not A Slug'], 'Invalid client slug'],
        [['--client=crm', '--client=other'], 'Unknown argument'],
        [['--client=crm', '--dryrun'], 'Unknown argument'],
        [['crm'], 'Unknown argument']
    ])('refuses %j', (argv, reason) => {
        // Act
        const result = parseIntegrationBackfillArgs({ argv });

        // Assert
        expect(result.ok).toBe(false);
        expect(result.ok ? '' : result.reason).toContain(reason);
        expect(result.ok ? '' : result.reason).toContain('--client=<slug>');
    });
});
