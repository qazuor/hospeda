/**
 * The export link of one unit of a complex or hotel (HOS-4089): its state, issuing it (the URL
 * shows once) and revoking it. Same rules as the link of a common listing
 * (`../calendarExport.ts`): owner only, and only issuing needs the plan.
 *
 * A unit that is deleted or of another listing answers 404. Its status does not matter: a
 * hidden, stored or out-of-service unit keeps its link.
 *
 * @module routes/accommodation/protected/units/calendarExport
 */
import {
    CalendarExportIssueResponseSchema,
    CalendarExportRevokeResponseSchema,
    CalendarExportStatusResponseSchema,
    UnitHttpParamsSchema,
    VerticalEnum
} from '@repo/schemas';
import {
    getCalendarExportState,
    issueCalendarExport,
    revokeCalendarExport
} from '../../../../services/calendar-export/calendar-export.service';
import { createProtectedRoute } from '../../../../utils/route-factory';
import {
    assertExportableListing,
    CALENDAR_EXPORT_PERMISSIONS,
    NO_STORE,
    requireExportOwner,
    toIssueResponse
} from '../calendarExport.shared';
import { requireLiveUnit, toUnitScope } from './live-unit.shared';

const path = '/{id}/units/{unitId}/calendar-export';

/** GET: whether the unit has a live link, never the URL. */
export const protectedUnitCalendarExportStatusRoute = createProtectedRoute({
    method: 'get',
    path,
    requiredPermissions: CALENDAR_EXPORT_PERMISSIONS,
    summary: 'Get the iCal export status of a unit (owner)',
    description:
        'Tells whether the unit has a live export feed and when it was issued. Never returns the ' +
        'URL: a lost URL is regenerated. No entitlement gate, so a downgraded owner still sees it.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    responseSchema: CalendarExportStatusResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', NO_STORE);
        const scope = toUnitScope(params);
        const { ownerId } = await requireExportOwner(ctx, scope.accommodationId);
        await requireLiveUnit(scope);
        return getCalendarExportState({ ...scope, ownerId });
    }
});

/** POST: issues or regenerates the link of the unit. */
export const protectedUnitCalendarExportIssueRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path,
    requiredPermissions: CALENDAR_EXPORT_PERMISSIONS,
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose, as the link of a common listing: the contract is the trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Issue or regenerate the iCal export URL of a unit (owner)',
    description:
        'Creates the secret iCal feed URL of the unit, or regenerates it: the previous URL stops ' +
        'working immediately, and the links of the other units do not change. The full URL is ' +
        'returned once. Requires a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    responseSchema: CalendarExportIssueResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', NO_STORE);
        const scope = toUnitScope(params);
        const accommodation = await requireExportOwner(ctx, scope.accommodationId);
        assertExportableListing({ accommodation });
        await requireLiveUnit(scope);
        return toIssueResponse(
            await issueCalendarExport({ ...scope, ownerId: accommodation.ownerId })
        );
    }
});

/** DELETE: revokes the link of the unit. */
export const protectedUnitCalendarExportRevokeRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path,
    requiredPermissions: CALENDAR_EXPORT_PERMISSIONS,
    summary: 'Revoke the iCal export URL of a unit (owner)',
    description:
        'Revokes the live export feed of the unit and no other. Idempotent: revoking when there is ' +
        'none answers { revoked: false }. No entitlement gate, so a downgraded owner can revoke.',
    tags: ['Accommodations'],
    requestParams: UnitHttpParamsSchema.shape,
    responseSchema: CalendarExportRevokeResponseSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', NO_STORE);
        const scope = toUnitScope(params);
        await requireExportOwner(ctx, scope.accommodationId);
        await requireLiveUnit(scope);
        return revokeCalendarExport(scope);
    }
});

/** The three routes, to mount together. */
export const protectedUnitCalendarExportRoutes = [
    protectedUnitCalendarExportStatusRoute,
    protectedUnitCalendarExportIssueRoute,
    protectedUnitCalendarExportRevokeRoute
] as const;
