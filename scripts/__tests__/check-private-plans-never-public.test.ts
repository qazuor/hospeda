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
    const unsafeQueries = {
        noWhere: 'db.select().from(plans)',
        orderedWithoutWhere: 'db.select().from(planVersions).orderBy(asc(planVersions.rank))',
        distinct: 'db.selectDistinct().from(plans).where(eq(plans.vertical, v))',
        distinctOn:
            'db.selectDistinctOn([planVersions.planId]).from(planVersions).where(eq(planVersions.sellable, true))',
        relational: 'db.query.plans.findMany({ where: eq(plans.vertical, v) })',
        relationalWithoutWhere: 'db.query.planVersions.findMany()',
        rightJoin:
            'db.select().from(verticals).rightJoin(plans, eq(plans.vertical, verticals.id)).where(eq(verticals.id, v))',
        fullJoin: 'db.select().from(verticals).fullJoin(plans, eq(plans.vertical, verticals.id))',
        leftJoin: 'db.select().from(verticals).leftJoin(plans, eq(plans.vertical, verticals.id))',
        innerJoinPredicate:
            'db.select().from(verticals).innerJoin(plans, eq(plans.vertical, verticals.id)).where(eq(verticals.id, v))',
        roleNull: 'db.select().from(plans).where(isNull(plans.role))',
        slug: 'db.select().from(plans).where(eq(plans.slug, slug))',
        bracketColumn: "db.select().from(plans).where(eq(plans['vertical'], v))",
        bracketTable:
            "db['select']().from(schema['plans']).where(eq(schema['plans']['vertical'], v))",
        bracketRelational: "db['query']['plans']['findMany']({})",
        count: 'db.$count(plans, eq(plans.vertical, v))',
        countWithoutWhere: 'db.$count(planVersions)',
        selectedCount: 'db.select({ total: count() }).from(plans)',
        outerJoinPublicOn:
            "db.select().from(verticals).rightJoin(plans, eq(plans.visibility, 'PUBLIC'))",
        dynamicPredicate: 'db.select().from(plans).where(predicate)',
        rawWhere: 'db.select().from(plans).where(sql`vertical = ${v}`)',
        columnAsIdentity: 'db.select().from(planVersions).where(eq(planVersions.planId, plans.id))',
        joinedColumnAsIdentity:
            'db.select().from(planVersions).innerJoin(verticals, on).where(eq(planVersions.planId, verticals.id))',
        findFirstWithoutWhere: 'db.query.plans.findFirst()',
        findFirstBySlug: 'db.query.plans.findFirst({ where: eq(plans.slug, slug) })'
    };
    it.each(Object.entries(unsafeQueries))('I1 rejects %s', (_name, query) => {
        expect(
            scanPrivatePlanSource({
                path: 'packages/new/src/reader.ts',
                source: `async function reader() { return ${query}; }`
            })
        ).toHaveLength(1);
    });
    it.each([
        "db.selectDistinct().from(plans).where(eq(plans.visibility, 'PUBLIC'))",
        "db.query.plans.findMany({ where: eq(plans.visibility, 'PUBLIC') })",
        "db.$count(plans, eq(plans.visibility, 'PUBLIC'))",
        "db['select']().from(schema['plans']).where(eq(schema['plans']['visibility'], 'PUBLIC'))",
        "db.select().from(verticals).innerJoin(plans, and(eq(plans.vertical, verticals.id), eq(plans.visibility, 'PUBLIC')))"
    ])('I1 accepts explicitly filtered query %s', (query) => {
        expect(
            scanPrivatePlanSource({
                path: 'packages/new/src/reader.ts',
                source: `async function reader() { return ${query}; }`
            })
        ).toEqual([]);
    });
    it.each([
        'db.select().from(planVersions).where(eq(planVersions.planId, input.planId))',
        'db.query.plans.findFirst({ where: eq(plans.id, id) })'
    ])('accepts a read bound to a given id %s', (query) => {
        expect(
            scanPrivatePlanSource({
                path: 'packages/new/src/reader.ts',
                source: `async function reader() { return ${query}; }`
            })
        ).toEqual([]);
    });
    it('does not let an id predicate excuse a mandatory public reader', () => {
        const source =
            'async function findSellableCurrentVersions() { return db.select().from(plans).where(eq(plans.id, id)); }';
        expect(scanPrivatePlanSource({ path, source, inventory: {} })).toEqual([
            `${path}:1: findSellableCurrentVersions lists plans without PUBLIC visibility`
        ]);
    });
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
