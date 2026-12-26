import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// These were independently shipped entry points, not necessarily reachable from a route.
// Mounting live routes alone would not catch one being accidentally reintroduced.
describe('retired admin modules', () => {
    it.each([
        ['F3.30a', 'components/table/VirtualizedDataTable.tsx'],
        ['F3.31', 'components/forms/ValidatedForm.tsx'],
        ['F3.32', 'components/cache/CacheMonitor.tsx'],
        ['F3.33', 'features/accommodations/hooks/useGeocoding.ts'],
        ['F3.34', 'hooks/useEntityPage.ts'],
        ['F3.35a', 'components/entity-form/EntityFormLayout.tsx'],
        ['F3.35b', 'components/entity-view/EntityViewLayout.tsx'],
        ['F3.35c', 'components/entity-form/fields/AvatarUpload.tsx'],
        ['F3.37', 'features/venue/components/VenueForm.tsx'],
        ['F3.38', 'lib/error-boundaries/EntityErrorBoundary.tsx'],
        ['F3.39a', 'components/tags/TagPicker.tsx'],
        ['F3.39b', 'features/billing/PlanLimitGate.tsx']
    ])('%s leaves %s retired', (_sheet, path) => {
        expect(existsSync(new URL(`../src/${path}`, import.meta.url))).toBe(false);
    });
});

describe('tests of retired admin modules', () => {
    it.each([
        ['F3.35c', 'test/components/entity-form/fields/AvatarUpload.test.tsx'],
        ['F3.37', 'src/features/venue/__tests__/VenueForm.test.tsx'],
        ['F3.39a', 'src/components/tags/__tests__/TagPicker.test.tsx'],
        ['F3.39b', 'test/features/billing/PlanLimitGate.test.tsx']
    ])('%s removes %s', (_sheet, path) => {
        expect(existsSync(new URL(`../${path}`, import.meta.url))).toBe(false);
    });
});
