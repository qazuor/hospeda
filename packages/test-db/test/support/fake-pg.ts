/**
 * A fake Postgres cluster that understands exactly the statements
 * `@repo/test-db` sends, enforces the rules that matter (a template cannot be
 * dropped, a DB with connections cannot be dropped/renamed/cloned without
 * FORCE, names are unique) and records every call in order.
 */
import type { SqlClient, SqlClientFactory, SqlRow } from '../../src/sql-client';

/** One database in the fake cluster. */
export interface FakeDb {
    comment: string | null;
    connections: number;
    isTemplate: boolean;
    allowConnections: boolean;
}

/** One recorded call. */
export interface FakeCall {
    readonly client: number;
    readonly url: string;
    readonly sql: string;
    readonly values?: readonly unknown[];
}

/** Error with a SQLSTATE, like the one `pg` throws. */
export class FakePgError extends Error {
    constructor(
        message: string,
        public readonly code: string
    ) {
        super(message);
        this.name = 'FakePgError';
    }
}

const LOCK = "SELECT pg_advisory_lock(hashtext('hospeda_it_tpl'))";
const UNLOCK = "SELECT pg_advisory_unlock(hashtext('hospeda_it_tpl'))";

/** The fake cluster. */
export class FakeCluster {
    readonly dbs = new Map<string, FakeDb>();
    readonly calls: FakeCall[] = [];
    lockHolder: number | null = null;
    private nextClient = 1;
    /** Open clients (connected and not ended). */
    readonly open = new Set<number>();
    /** Called before every statement; return an Error to make it fail. */
    beforeStatement: (sql: string, client: number) => Error | undefined = () => undefined;

    constructor(initial: Record<string, Partial<FakeDb>> = {}) {
        for (const [name, db] of Object.entries(initial)) this.addDb(name, db);
    }

    /** Adds a database. */
    addDb(name: string, db: Partial<FakeDb> = {}): void {
        this.dbs.set(name, {
            comment: null,
            connections: 0,
            isTemplate: false,
            allowConnections: true,
            ...db
        });
    }

    /** Only the SQL text of every statement, in order (no connect/end). */
    get statements(): string[] {
        return this.calls.filter((c) => !c.sql.startsWith('<')).map((c) => c.sql);
    }

    /** The factory to inject. */
    readonly factory: SqlClientFactory = (url) => {
        const id = this.nextClient++;
        const client: SqlClient = {
            connect: async () => {
                this.calls.push({ client: id, url, sql: '<connect>' });
                this.open.add(id);
            },
            query: async (text, values) => {
                const sql = text.replace(/\s+/g, ' ').trim();
                this.calls.push({ client: id, url, sql, ...(values ? { values } : {}) });
                const injected = this.beforeStatement(sql, id);
                if (injected) throw injected;
                return { rows: this.run(sql, values ?? [], id) };
            },
            end: async () => {
                this.calls.push({ client: id, url, sql: '<end>' });
                this.open.delete(id);
                if (this.lockHolder === id) this.lockHolder = null;
            }
        };
        return client;
    };

    private get(name: string): FakeDb {
        const db = this.dbs.get(name);
        if (!db) throw new FakePgError(`database "${name}" does not exist`, '3D000');
        return db;
    }

    /** Statements recognised by pattern; each handler gets the capture groups. */
    private readonly patterned: ReadonlyArray<
        readonly [RegExp, (groups: readonly (string | undefined)[]) => void]
    > = [
        [
            /^DROP DATABASE IF EXISTS "([^"]+)"( WITH \(FORCE\))?$/,
            ([name = '', force]) => {
                const db = this.dbs.get(name);
                if (!db) return;
                if (db.isTemplate)
                    throw new FakePgError('cannot drop a template database', '55000');
                if (db.connections > 0 && !force) {
                    throw new FakePgError(
                        `database "${name}" is being accessed by other users`,
                        '55006'
                    );
                }
                this.dbs.delete(name);
            }
        ],
        [
            /^CREATE DATABASE "([^"]+)"(?: TEMPLATE "([^"]+)")?$/,
            ([name = '', template]) => {
                if (this.dbs.has(name)) {
                    throw new FakePgError(`database "${name}" already exists`, '42P04');
                }
                if (template !== undefined && this.get(template).connections > 0) {
                    throw new FakePgError(
                        'source database is being accessed by other users',
                        '55006'
                    );
                }
                this.addDb(name);
            }
        ],
        [
            /^COMMENT ON DATABASE "([^"]+)" IS '([^']*)'$/,
            ([name = '', comment = '']) => {
                this.get(name).comment = comment;
            }
        ],
        [
            /^ALTER DATABASE "([^"]+)" WITH IS_TEMPLATE (true|false)( ALLOW_CONNECTIONS false)?$/,
            ([name = '', isTemplate, noConnections]) => {
                const db = this.get(name);
                db.isTemplate = isTemplate === 'true';
                if (noConnections) db.allowConnections = false;
            }
        ],
        [
            /^ALTER DATABASE "([^"]+)" RENAME TO "([^"]+)"$/,
            ([from = '', to = '']) => {
                const db = this.get(from);
                if (db.connections > 0)
                    throw new FakePgError('database is being accessed', '55006');
                if (this.dbs.has(to))
                    throw new FakePgError(`database "${to}" already exists`, '42P04');
                this.dbs.delete(from);
                this.dbs.set(to, db);
            }
        ]
    ];

    private run(sql: string, values: readonly unknown[], client: number): readonly SqlRow[] {
        if (sql === 'SELECT 1 FROM pg_database WHERE datname = $1') {
            return this.dbs.has(String(values[0])) ? [{ '?column?': 1 }] : [];
        }
        if (sql === LOCK) {
            if (this.lockHolder !== null && this.lockHolder !== client) {
                throw new Error('fake: lock already held by another client (would block forever)');
            }
            this.lockHolder = client;
            return [{ pg_advisory_lock: '' }];
        }
        if (sql === UNLOCK) {
            const held = this.lockHolder === client;
            if (held) this.lockHolder = null;
            return [{ pg_advisory_unlock: held }];
        }
        if (sql.startsWith('SELECT d.datname,')) {
            const prefix = String(values[0]);
            return [...this.dbs.entries()]
                .filter(([name]) => name.startsWith(prefix))
                .map(([name, db]) => ({
                    datname: name,
                    comment: db.comment,
                    connections: db.connections
                }));
        }
        if (sql.startsWith('SELECT pg_terminate_backend(pid)')) {
            const db = this.dbs.get(String(values[0]));
            if (db) db.connections = 0;
            return [];
        }
        for (const [pattern, handle] of this.patterned) {
            const match = pattern.exec(sql);
            if (match) {
                handle(match.slice(1));
                return [];
            }
        }
        if (/^CREATE EXTENSION IF NOT EXISTS "[a-z-]+"$/.test(sql)) return [];
        throw new Error(`fake: unexpected statement: ${sql}`);
    }
}

/** A marker comment as `@repo/test-db` writes it. */
export function marker(iso: string): string {
    return `hospeda-test-db created_at=${iso}`;
}
