import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    checkPrivatePlansNeverPublic,
    scanPrivatePlanSource
} from '../check-private-plans-never-public';

const root = resolve(import.meta.dirname, '../..');
const path = 'packages/db/src/models/plan-catalog/plan-catalog.model.ts';

describe('private plans never public guard', () => {
    it('accepts the real tree', () => {
        expect(checkPrivatePlansNeverPublic(root)).toEqual([]);
    });
    it('discovers a newly named listing without a PUBLIC predicate', () => {
        const source = `async function newReader() { return db.select().from(planVersions).where(eq(planVersions.current, true)); }`;
        expect(scanPrivatePlanSource({ path: 'packages/new/src/reader.ts', source })).toHaveLength(
            1
        );
    });
    it('does not let an adjacent safe query excuse an unsafe query or an OR predicate', () => {
        const source = `async function list() {
            await db.select().from(plans).where(and(eq(plans.vertical, vertical), eq(plans.visibility, 'PUBLIC')));
            return db.select().from(plans).where(or(eq(plans.vertical, vertical), eq(plans.visibility, 'PUBLIC')));
        }`;
        expect(scanPrivatePlanSource({ path: 'packages/new/src/reader.ts', source })).toHaveLength(
            1
        );
    });
    it('fails after removing a real filter or renaming its function', () => {
        const source = readFileSync(resolve(root, path), 'utf8');
        expect(
            scanPrivatePlanSource({
                path,
                source: source.replace("eq(planVersions.visibility, 'PUBLIC'),", '')
            })
        ).not.toEqual([]);
        expect(
            scanPrivatePlanSource({
                path,
                source: source.replaceAll('findSellableCurrentVersions', 'renamedReader')
            })
        ).toContain(`${path}: required public reader findSellableCurrentVersions is missing`);
    });
    it('requires the refusal in each preview and confirmation independently', () => {
        const path = 'packages/service-core/src/services/billing/pricing/cycle-price.service.ts';
        const source = readFileSync(resolve(root, path), 'utf8');
        const broken = source.replace(
            "reason: 'PRIVATE_PLAN_VERSION_NOT_ALLOWED'",
            "reason: 'WRONG_REASON'"
        );
        expect(scanPrivatePlanSource({ path, source: broken })).toEqual([
            `${path}: previewCyclePrice lacks PRIVATE_PLAN_VERSION_NOT_ALLOWED refusal`
        ]);
    });
    it('loses an exception when its named function is renamed', () => {
        const source = readFileSync(resolve(root, path), 'utf8');
        expect(
            scanPrivatePlanSource({
                path,
                source: source.replaceAll('findCurrentPlanVersion', 'renamedIdentityReader')
            })
        ).not.toEqual([]);
    });
});
