/**
 * @file admin-audit-labels.guard.test.ts
 * @description Every entity and action the audit register can record has a Spanish name
 * in the panel (HOS-4621). The lists come from the REAL mounted app, and the events from
 * the `AuditEventType` vocabulary, so a new route or event without a name fails here.
 *
 * It cannot see rows recorded by routes that no longer exist.
 *
 * @module test/static-guards/admin-audit-labels
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditEventType } from '@repo/logger';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { classifyAuditLogType } from '../../src/utils/audit-logger';
import { validateApiEnv } from '../../src/utils/env';
import { getRouteManifest, type RouteManifestRow } from '../helpers/route-manifest';

const { auditChanges } = JSON.parse(
    readFileSync(
        resolve(import.meta.dirname, '../../../../packages/i18n/src/locales/es/admin-pages.json'),
        'utf8'
    )
) as { auditChanges: Record<'entities' | 'actions' | 'events', Record<string, unknown>> };

const unnamed = (names: Record<string, unknown>, codes: readonly string[]): readonly string[] =>
    [...new Set(codes)]
        .filter((code) => {
            const found = code
                .split('.')
                .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], names);
            return typeof found !== 'string';
        })
        .sort();

describe('HOS-4621 static guard: the audit register has no nameless code', () => {
    let recorded: readonly NonNullable<RouteManifestRow['auditIdentity']>[] = [];

    beforeAll(() => {
        validateApiEnv();
        recorded = getRouteManifest({ app: initApp() }).rows.flatMap(
            (row) => row.auditIdentity ?? []
        );
    });

    it('walks the real app (not vacuous)', () => {
        expect(recorded.length).toBeGreaterThanOrEqual(400);
    });

    it('names every entity', () => {
        expect(
            unnamed(
                auditChanges.entities,
                recorded.map(({ entity }) => entity)
            )
        ).toEqual([]);
    });

    it('names every action', () => {
        expect(
            unnamed(
                auditChanges.actions,
                recorded.map(({ action }) => action)
            )
        ).toEqual([]);
    });

    it.each([
        'entities',
        'actions'
    ] as const)('gives no two %s the same name, or a filter would offer it twice', (group) => {
        const names = Object.values(auditChanges[group]);
        expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    });

    it('names every event of the audit family', () => {
        const events = Object.values(AuditEventType).filter(
            (event) => classifyAuditLogType(event) === 'audit'
        );
        expect(unnamed(auditChanges.events, events)).toEqual([]);
    });
});
