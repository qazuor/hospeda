import { describe, expect, it } from 'vitest';
import {
    AuditLogEntryFilterSchema,
    AuditLogEntrySchema
} from '../../src/entities/auditLogEntry/index.js';

const SUBJECT_ID = 'c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33';

describe('AuditLogEntryFilterSchema — admin change filters (HOS-3787)', () => {
    it.each([
        { entity: 'accommodations' },
        { action: 'restore' },
        { targetId: 'listing-coverage-reconciler' },
        { subjectId: SUBJECT_ID },
        { entity: 'accommodations', action: 'update', targetId: 'abc', subjectId: SUBJECT_ID }
    ])('accepts %j', (filter) => {
        expect(AuditLogEntryFilterSchema.parse(filter)).toEqual({
            ...filter,
            page: 1,
            pageSize: 50
        });
    });

    it.each([
        { entity: '' },
        { entity: 'x'.repeat(81) },
        { action: '' },
        { action: 'x'.repeat(81) },
        { targetId: '' },
        { targetId: 'x'.repeat(256) },
        { subjectId: 'not-a-uuid' }
    ])('rejects the malformed filter %j', (filter) => {
        expect(AuditLogEntryFilterSchema.safeParse(filter).success).toBe(false);
    });

    it.each(['logType', 'entityId', 'changedFields'])('rejects the unknown filter %s', (key) => {
        expect(AuditLogEntryFilterSchema.safeParse({ [key]: 'audit' }).success).toBe(false);
    });
});

describe('AuditLogEntrySchema — admin change columns (HOS-3787)', () => {
    const row = {
        id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
        logType: 'audit',
        eventType: 'admin.mutation',
        severity: 'info',
        message: 'PATCH /api/v1/admin/accommodations/:id',
        loggedAt: '2026-12-26T00:00:00Z',
        createdAt: '2026-12-26T00:00:00Z'
    };

    it('keeps who, what and which fields', () => {
        const columns = {
            subjectId: SUBJECT_ID,
            entity: 'accommodations',
            action: 'update',
            changedFields: ['name', 'email']
        };
        expect(AuditLogEntrySchema.parse({ ...row, ...columns })).toMatchObject(columns);
    });

    it('reads the rows written before the columns existed', () => {
        const old = { subjectId: null, entity: null, action: null, changedFields: null };
        expect(AuditLogEntrySchema.parse({ ...row, ...old })).toMatchObject(old);
    });
});
