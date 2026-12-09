import { getTableConfig } from 'drizzle-orm/pg-core';
import { expect, it } from 'vitest';
import {
    newsletterCampaignDeliveries,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterScheduleVersions
} from '../../src/schemas/newsletter/index.ts';

it('keeps both restrictive version foreign keys structural despite their cycle', () => {
    const scheduleFk = getTableConfig(newsletterSchedules).foreignKeys.find(
        (key) => key.getName() === 'newsletter_schedules_current_version_owner_fk'
    );
    const versionFk = getTableConfig(newsletterScheduleVersions).foreignKeys.find(
        (key) => key.reference().columns[0] === newsletterScheduleVersions.scheduleId
    );

    expect(scheduleFk?.reference().columns.map(({ name }) => name)).toEqual([
        'id',
        'current_version_id'
    ]);
    expect(scheduleFk?.reference().foreignColumns.map(({ name }) => name)).toEqual([
        'schedule_id',
        'id'
    ]);
    expect(versionFk?.reference().foreignColumns).toEqual([newsletterSchedules.id]);
    expect([scheduleFk?.onDelete, versionFk?.onDelete]).toEqual(['restrict', 'restrict']);
});

it.each([
    [
        newsletterScheduleRuns,
        'newsletter_schedule_runs_slot_uniq',
        ['schedule_id', 'slot_at'],
        true
    ],
    [
        newsletterScheduleRunItems,
        'newsletter_schedule_run_items_entity_uniq',
        ['run_id', 'block_key', 'entity_id'],
        true
    ],
    [
        newsletterCampaignDeliveries,
        'newsletter_deliveries_subscriber_status_created_idx',
        ['subscriber_id', 'status', 'created_at'],
        false
    ]
] as const)('declares index %s / %s with the expected key order', (table, name, columns, unique) => {
    const index = getTableConfig(table).indexes.find(({ config }) => config.name === name);

    expect(index?.config.columns).toEqual(
        columns.map((column) => expect.objectContaining({ name: column }))
    );
    expect(index?.config.unique).toBe(unique);
});
