/**
 * HOS-2780 AC-17 / AC-24: every synthetic example handed to integration clients
 * (`.specs/HOS-2780-integraciones-salientes/docs/examples/`) parses `.strict()`
 * against its schema, so the files cannot drift from the contract.
 *
 * - `<type>.json` is a full event envelope of that type (`IntegrationEventSchema`:
 *   envelope, subject rules and the strict `data` schema of the type).
 * - `catalog.json` is the body of `GET /api/v1/integrations/catalog`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    INTEGRATION_EVENT_TYPES,
    IntegrationCatalogSchema,
    IntegrationEventSchema
} from '../../src/index.js';

const EXAMPLES_DIR = join(
    import.meta.dirname,
    '../../../../.specs/HOS-2780-integraciones-salientes/docs/examples'
);

/** The catalog response example; every other file is an event of its file name's type. */
const CATALOG_FILE = 'catalog.json';

/** Event types HOS-2780 PR 2 and PR 3 emit: each must have its example. */
const EXAMPLE_EVENT_TYPES = [
    'user.created',
    'user.updated',
    'listing.created',
    'listing.updated',
    'listing.status_changed',
    'trial.started',
    'trial.extended',
    'trial.reopened',
    'trial.ended',
    'account.closed',
    'catalog.changed',
    'subscription.created',
    'subscription.status_changed',
    'subscription.plan_changed',
    'payment.credited',
    'payment.released',
    'payment.refunded',
    'payment.chargeback_reversed',
    'agreement.version_changed'
] as const;

const files = readdirSync(EXAMPLES_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort();
const eventFiles = files.filter((file) => file !== CATALOG_FILE);

function readJson(file: string): unknown {
    return JSON.parse(readFileSync(join(EXAMPLES_DIR, file), 'utf8'));
}

/** An event file names its type, except a second example of a type (`.agreement`). */
function typeFromFile(file: string): string {
    return file.replace(/\.json$/, '').replace(/\.agreement$/, '');
}

describe('integration examples (docs/examples)', () => {
    it('holds the catalog example and one example per event type of PR 2 and PR 3', () => {
        // Arrange
        const types = eventFiles.map((file) => file.replace(/\.json$/, ''));

        // Assert
        expect(files).toContain(CATALOG_FILE);
        for (const type of EXAMPLE_EVENT_TYPES) expect(types, type).toContain(type);
    });

    it('names every event file after a catalog event type', () => {
        for (const file of eventFiles) {
            expect(INTEGRATION_EVENT_TYPES as readonly string[], file).toContain(
                typeFromFile(file)
            );
        }
    });

    it.each(eventFiles)('%s is a valid envelope of its type', (file) => {
        // Act
        const parsed = IntegrationEventSchema.safeParse(readJson(file));

        // Assert
        expect(parsed.error?.issues ?? [], file).toEqual([]);
        expect(parsed.data?.type).toBe(typeFromFile(file));
        expect(parsed.data?.historical).toBe(false);
    });

    it('catalog.json is a valid catalog body without monthlyListAmountMinor', () => {
        // Arrange
        const raw = readJson(CATALOG_FILE);

        // Act
        const parsed = IntegrationCatalogSchema.safeParse(raw);

        // Assert
        expect(parsed.error?.issues ?? []).toEqual([]);
        expect(JSON.stringify(raw)).not.toContain('monthlyListAmountMinor');
        expect(parsed.data?.verticals.find((v) => v.vertical === 'partner')?.trialDays).toBeNull();
    });

    it('rejects an undeclared field in a catalog option (strict)', () => {
        // Arrange
        const raw = readJson(CATALOG_FILE) as {
            verticals: { plans: { options: Record<string, unknown>[] }[] }[];
        };
        const option = raw.verticals[0]?.plans[0]?.options[0];
        if (option) option.monthlyListAmountMinor = 100;

        // Act / Assert
        expect(IntegrationCatalogSchema.safeParse(raw).success).toBe(false);
    });
});
