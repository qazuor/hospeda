/**
 * HOS-2766 T-021 — `session.surface` column, CHECK and index.
 *
 * Each Better Auth session records the app (surface) that minted it, so the
 * per-user cap and the surface guard can tell web and admin rows apart. These
 * in-process tests inspect the Drizzle metadata via `getTableConfig`; they do
 * NOT need a running PostgreSQL. The CHECK rejecting a foreign value at the
 * database level is exercised against a real database when the migration is
 * applied (T-022).
 */
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { sessions } from '../../src/schemas/user/session.dbschema.ts';

const dialect = new PgDialect();

describe('session.surface (HOS-2766)', () => {
    it('is a NOT NULL text column defaulting to web', () => {
        // Arrange
        const { columns } = getTableConfig(sessions);

        // Act
        const column = columns.find((c) => c.name === 'surface');

        // Assert
        expect(column).toBeDefined();
        expect(column?.getSQLType()).toBe('text');
        expect(column?.notNull).toBe(true);
        expect(column?.default).toBe('web');
    });

    it('declares session_surface_check limiting the value to web and admin', () => {
        // Arrange
        const { checks } = getTableConfig(sessions);

        // Act
        const check = checks.find((c) => c.name === 'session_surface_check');
        const sql = check ? dialect.sqlToQuery(check.value).sql : '';

        // Assert
        expect(check).toBeDefined();
        expect(sql).toContain('"surface"');
        expect(sql).toContain("IN ('web', 'admin')");
    });

    it('declares session_user_surface_created_idx on (user_id, surface, created_at)', () => {
        // Arrange
        const { indexes } = getTableConfig(sessions);

        // Act
        const index = indexes.find((i) => i.config.name === 'session_user_surface_created_idx');
        const columnNames = index?.config.columns.map((c) => ('name' in c ? c.name : undefined));

        // Assert
        expect(index).toBeDefined();
        expect(columnNames).toEqual(['user_id', 'surface', 'created_at']);
    });
});
