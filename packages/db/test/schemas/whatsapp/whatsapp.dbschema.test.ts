/**
 * Schema-level unit tests for the WhatsApp assistant tables (HOS-2185 T-011, T-012).
 *
 * In-process: they inspect Drizzle's `getTableConfig` metadata and need no database.
 */

import type { PgTable } from 'drizzle-orm/pg-core';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import * as schemas from '../../../src/schemas/index.ts';
import {
    WHATSAPP_INBOUND_STATUSES,
    WHATSAPP_INBOUND_TYPES,
    whatsappInboundMessages
} from '../../../src/schemas/whatsapp/whatsapp-inbound-message.dbschema.ts';
import {
    WHATSAPP_LINK_REVOKED_KINDS,
    whatsappLinks
} from '../../../src/schemas/whatsapp/whatsapp-link.dbschema.ts';
import { whatsappLinkCodes } from '../../../src/schemas/whatsapp/whatsapp-link-code.dbschema.ts';
import {
    WHATSAPP_LINK_REVIEW_STATUSES,
    whatsappLinkReviewRequests
} from '../../../src/schemas/whatsapp/whatsapp-link-review-request.dbschema.ts';
import {
    WHATSAPP_OUTBOUND_KINDS,
    WHATSAPP_OUTBOUND_STATUSES,
    whatsappOutboundMessages
} from '../../../src/schemas/whatsapp/whatsapp-outbound-message.dbschema.ts';
import {
    WHATSAPP_PENDING_ACTION_RESOLUTIONS,
    whatsappPendingActions
} from '../../../src/schemas/whatsapp/whatsapp-pending-action.dbschema.ts';

function cols(table: PgTable) {
    return getTableConfig(table).columns;
}

function col(table: PgTable, name: string) {
    return cols(table).find((c) => c.name === name);
}

function idx(table: PgTable, name: string) {
    return getTableConfig(table).indexes.find((i) => i.config.name === name);
}

function idxColumns(table: PgTable, name: string): string[] {
    return (idx(table, name)?.config.columns ?? []).map((c) => (c as { name: string }).name);
}

describe('whatsapp_inbound_message schema', () => {
    const t = whatsappInboundMessages;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_inbound_message');
        expect(schemas.whatsappInboundMessages).toBe(t);
    });

    it('has every column the spec lists', () => {
        const names = cols(t).map((c) => c.name);
        for (const n of [
            'id',
            'wamid',
            'from_phone',
            'user_id',
            'type',
            'body',
            'button_payload',
            'status',
            'attempts',
            'lease_until',
            'received_at',
            'created_at',
            'updated_at'
        ]) {
            expect(names).toContain(n);
        }
    });

    it('requires wamid and makes it unique (idempotency key)', () => {
        expect(col(t, 'wamid')?.notNull).toBe(true);
        const uniques = getTableConfig(t).uniqueConstraints.map((u) =>
            u.columns.map((c) => c.name)
        );
        const uniqueIdx = getTableConfig(t).indexes.filter((i) => i.config.unique);
        const viaConstraint = uniques.some((c) => c.length === 1 && c[0] === 'wamid');
        const viaIndex = uniqueIdx.some((i) => i.config.columns.length === 1);
        expect(viaConstraint || viaIndex || col(t, 'wamid')?.isUnique).toBe(true);
    });

    it('keeps user_id nullable with an FK to users', () => {
        expect(col(t, 'user_id')?.notNull).toBe(false);
        expect(getTableConfig(t).foreignKeys.length).toBeGreaterThanOrEqual(1);
    });

    it('defaults attempts to 0 and status to pending', () => {
        expect(col(t, 'attempts')?.default).toBe(0);
        expect(col(t, 'status')?.default).toBe('pending');
    });

    it('declares the status and type vocabularies', () => {
        expect([...WHATSAPP_INBOUND_STATUSES]).toEqual([
            'pending',
            'processing',
            'done',
            'failed',
            'ignored'
        ]);
        expect([...WHATSAPP_INBOUND_TYPES]).toEqual(['text', 'interactive', 'audio', 'other']);
    });

    it('indexes (status, lease_until) for recovery and created_at for retention', () => {
        const names = getTableConfig(t).indexes.map((i) => i.config.name);
        expect(names).toContain('whatsapp_inbound_message_status_lease_idx');
        expect(idxColumns(t, 'whatsapp_inbound_message_status_lease_idx')).toEqual([
            'status',
            'lease_until'
        ]);
        expect(idxColumns(t, 'whatsapp_inbound_message_created_at_idx')).toEqual(['created_at']);
    });

    it('stores lease_until and received_at as timestamptz', () => {
        expect(col(t, 'lease_until')?.getSQLType()).toBe('timestamp with time zone');
        expect(col(t, 'received_at')?.getSQLType()).toBe('timestamp with time zone');
        expect(col(t, 'received_at')?.notNull).toBe(true);
    });
});

describe('whatsapp_outbound_message schema', () => {
    const t = whatsappOutboundMessages;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_outbound_message');
        expect(schemas.whatsappOutboundMessages).toBe(t);
    });

    it('has every column the spec lists', () => {
        const names = cols(t).map((c) => c.name);
        for (const n of [
            'id',
            'wamid',
            'user_id',
            'to_phone',
            'kind',
            'category',
            'status',
            'inbound_id',
            'created_at',
            'updated_at'
        ]) {
            expect(names).toContain(n);
        }
    });

    it('keeps wamid nullable (set after send) and unique', () => {
        expect(col(t, 'wamid')?.notNull).toBe(false);
        expect(col(t, 'wamid')?.isUnique).toBe(true);
    });

    it('keeps inbound_id nullable with an FK', () => {
        expect(col(t, 'inbound_id')?.notNull).toBe(false);
        expect(getTableConfig(t).foreignKeys.length).toBeGreaterThanOrEqual(2);
    });

    it('declares the kind and status vocabularies', () => {
        expect([...WHATSAPP_OUTBOUND_KINDS]).toEqual([
            'reply',
            'confirmation',
            'link_confirmed',
            'unlinked_notice',
            'not_in_plan',
            'quota_warning_80',
            'quota_cut_off',
            'quota_limit_reply',
            'expired_action',
            'non_text',
            'apology',
            'link_review_ack',
            'link_review_resolved',
            'link_review_rejected'
        ]);
        expect([...WHATSAPP_OUTBOUND_STATUSES]).toEqual([
            'queued',
            'sent',
            'delivered',
            'read',
            'failed'
        ]);
    });

    it('defaults category to service and status to queued', () => {
        expect(col(t, 'category')?.default).toBe('service');
        expect(col(t, 'status')?.default).toBe('queued');
    });

    it('indexes (user_id, kind, created_at) for the once-per-month notices', () => {
        expect(idxColumns(t, 'whatsapp_outbound_message_user_kind_created_idx')).toEqual([
            'user_id',
            'kind',
            'created_at'
        ]);
    });
});

describe('whatsapp_link schema', () => {
    const t = whatsappLinks;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_link');
        expect(schemas.whatsappLinks).toBe(t);
    });

    it('has the spec columns, with revoked_at nullable', () => {
        const names = cols(t).map((c) => c.name);
        for (const n of ['id', 'user_id', 'phone_e164', 'linked_at', 'revoked_at']) {
            expect(names).toContain(n);
        }
        expect(col(t, 'revoked_at')?.notNull).toBe(false);
        expect(col(t, 'user_id')?.notNull).toBe(true);
        expect(col(t, 'phone_e164')?.notNull).toBe(true);
    });

    it.each([
        ['whatsapp_link_active_user_unique', 'user_id'],
        ['whatsapp_link_active_phone_unique', 'phone_e164']
    ])('%s is a partial unique index on %s limited to active links', (name, column) => {
        const index = idx(t, name);
        expect(index).toBeDefined();
        expect(index?.config.unique).toBe(true);
        expect(idxColumns(t, name)).toEqual([column]);
        const where = index?.config.where ? new PgDialect().sqlToQuery(index.config.where).sql : '';
        expect(where).toContain('"revoked_at" IS NULL');
    });
});

describe('whatsapp_link revocation audit columns (HOS-2939)', () => {
    const t = whatsappLinks;

    it('adds nullable revoked_by, revoked_reason and revoked_kind', () => {
        for (const n of ['revoked_by', 'revoked_reason', 'revoked_kind']) {
            expect(col(t, n)?.notNull).toBe(false);
        }
        expect([...WHATSAPP_LINK_REVOKED_KINDS]).toEqual(['USER', 'ADMIN']);
    });

    it('closes revoked_kind with a CHECK that still allows NULL for history rows', () => {
        const check = getTableConfig(t).checks.find(
            (c) => c.name === 'whatsapp_link_revoked_kind_check'
        );
        const text = check ? new PgDialect().sqlToQuery(check.value).sql : '';
        expect(text).toContain('IS NULL');
        expect(text).toContain("'USER', 'ADMIN'");
    });
});

describe('whatsapp_inbound_message from_phone index (HOS-2939)', () => {
    it('indexes (from_phone, received_at) to find the latest inbound of a number', () => {
        expect(
            idxColumns(whatsappInboundMessages, 'whatsapp_inbound_message_from_phone_received_idx')
        ).toEqual(['from_phone', 'received_at']);
    });
});

describe('whatsapp_link_review_request schema (HOS-2939)', () => {
    const t = whatsappLinkReviewRequests;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_link_review_request');
        expect(schemas.whatsappLinkReviewRequests).toBe(t);
    });

    it('has the spec columns with the right nullability', () => {
        expect(col(t, 'phone_e164')?.notNull).toBe(true);
        expect(col(t, 'status')?.notNull).toBe(true);
        expect(col(t, 'status')?.default).toBe('PENDING');
        expect(col(t, 'requested_at')?.notNull).toBe(true);
        for (const n of [
            'requested_inbound_id',
            'requester_user_id',
            'target_link_id',
            'resolved_at',
            'resolved_by',
            'resolution_reason',
            'requester_notified_at'
        ]) {
            expect(col(t, n)?.notNull).toBe(false);
        }
    });

    it('declares the closed status vocabulary', () => {
        expect([...WHATSAPP_LINK_REVIEW_STATUSES]).toEqual([
            'PENDING',
            'REVOKED',
            'REJECTED',
            'SUPERSEDED'
        ]);
    });

    it('keeps one open request per number with a partial unique index', () => {
        const name = 'whatsapp_link_review_pending_phone_unique';
        const index = idx(t, name);
        expect(index?.config.unique).toBe(true);
        expect(idxColumns(t, name)).toEqual(['phone_e164']);
        const where = index?.config.where ? new PgDialect().sqlToQuery(index.config.where).sql : '';
        expect(where).toContain("= 'PENDING'");
    });

    it('requires a reason on a REVOKED or REJECTED row', () => {
        const check = getTableConfig(t).checks.find(
            (c) => c.name === 'whatsapp_link_review_resolution_check'
        );
        const text = check ? new PgDialect().sqlToQuery(check.value).sql : '';
        expect(text).toContain('"resolution_reason" IS NOT NULL');
        expect(text).toContain('"resolved_at" IS NOT NULL');
    });

    it('has no FK on requested_inbound_id (inbound rows are purged)', () => {
        const fkColumns = getTableConfig(t).foreignKeys.flatMap((fk) =>
            fk.reference().columns.map((c) => c.name)
        );
        expect(fkColumns).not.toContain('requested_inbound_id');
        expect(fkColumns).toEqual(
            expect.arrayContaining(['requester_user_id', 'target_link_id', 'resolved_by'])
        );
    });
});

describe('whatsapp_link_code schema', () => {
    const t = whatsappLinkCodes;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_link_code');
        expect(schemas.whatsappLinkCodes).toBe(t);
    });

    it('stores only a hash, unique, with expires_at required and used_at nullable', () => {
        const names = cols(t).map((c) => c.name);
        for (const n of ['id', 'user_id', 'code_hash', 'expires_at', 'used_at', 'created_at']) {
            expect(names).toContain(n);
        }
        expect(names).not.toContain('code');
        expect(col(t, 'code_hash')?.notNull).toBe(true);
        expect(col(t, 'code_hash')?.isUnique).toBe(true);
        expect(col(t, 'expires_at')?.notNull).toBe(true);
        expect(col(t, 'used_at')?.notNull).toBe(false);
    });
});

describe('whatsapp_pending_action schema', () => {
    const t = whatsappPendingActions;

    it('uses the singular table name and is exported from the schemas barrel', () => {
        expect(getTableConfig(t).name).toBe('whatsapp_pending_action');
        expect(schemas.whatsappPendingActions).toBe(t);
    });

    it('has the spec columns with the right nullability', () => {
        const names = cols(t).map((c) => c.name);
        for (const n of [
            'id',
            'user_id',
            'tool_name',
            'input',
            'preview_text',
            'confirmation_token',
            'expires_at',
            'resolved_at',
            'resolution',
            'created_at',
            'updated_at'
        ]) {
            expect(names).toContain(n);
        }
        expect(col(t, 'input')?.getSQLType()).toBe('jsonb');
        expect(col(t, 'input')?.notNull).toBe(true);
        expect(col(t, 'confirmation_token')?.notNull).toBe(false);
        expect(col(t, 'resolved_at')?.notNull).toBe(false);
        expect(col(t, 'resolution')?.notNull).toBe(false);
        expect(col(t, 'expires_at')?.notNull).toBe(true);
    });

    it('declares the resolution vocabulary', () => {
        expect([...WHATSAPP_PENDING_ACTION_RESOLUTIONS]).toEqual(['sent', 'cancelled', 'failed']);
    });
});
