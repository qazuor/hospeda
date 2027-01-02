/**
 * The owner's routes for the units of a complex or hotel (HOS-55).
 *
 * Literal paths go BEFORE the ones with a parameter: `/unit-groups/order` before
 * `/unit-groups/:groupId`, and any `/units/<word>` before `/units/:unitId`.
 */
import { createRouter } from '../../../../utils/create-app';
import { protectedUnitCalendarConnectIcalRoute } from './calendarConnectIcal';
import { protectedUnitCalendarExportRoutes } from './calendarExport';
import {
    protectedUnitCalendarConnectGoogleRoute,
    protectedUnitCalendarGoogleCalendarsRoute,
    protectedUnitCalendarGoogleSelectRoute
} from './calendarGoogle';
import {
    protectedUnitCalendarDisconnectRoute,
    protectedUnitCalendarSyncRoute,
    protectedUnitCalendarSyncStatusRoute
} from './calendarSync';
import {
    protectedCreateCommonAreaRoute,
    protectedDeleteCommonAreaRoute,
    protectedPatchCommonAreaRoute
} from './commonAreas';
import { protectedConversionRoutes } from './conversion';
import { protectedDeleteUnitGroupRoute, protectedDeleteUnitRoute } from './deleteUnits';
import { protectedChangeFamilyRoute } from './family';
import { protectedGetCommonAreasRoute } from './getCommonAreas';
import { protectedGetUnitsRoute } from './getUnits';
import { protectedUnitOccupancyBatchRoute } from './occupancyBatch';
import {
    protectedAddUnitGroupPhotoRoute,
    protectedGetUnitGroupPhotosRoute,
    protectedReorderUnitGroupPhotosRoute,
    protectedRestoreUnitGroupPhotoRoute
} from './unitGroupMedia';
import {
    protectedCreateUnitGroupRoute,
    protectedPatchUnitGroupRoute,
    protectedReorderUnitGroupsRoute,
    protectedSetUnitNounRoute
} from './unitGroups';
import { protectedUnitStatsRoute } from './unitStats';
import { protectedAddUnitsRoute, protectedPatchUnitRoute } from './units';
import { protectedUnitVisibilityRoute } from './visibility';

const app = createRouter();

app.route('/', protectedChangeFamilyRoute);
app.route('/', protectedGetUnitsRoute);
app.route('/', protectedSetUnitNounRoute);
app.route('/', protectedCreateUnitGroupRoute);
app.route('/', protectedReorderUnitGroupsRoute);
app.route('/', protectedPatchUnitGroupRoute);
app.route('/', protectedDeleteUnitGroupRoute);
app.route('/', protectedGetUnitGroupPhotosRoute);
app.route('/', protectedAddUnitGroupPhotoRoute);
app.route('/', protectedReorderUnitGroupPhotosRoute);
app.route('/', protectedRestoreUnitGroupPhotoRoute);
app.route('/', protectedAddUnitsRoute);
app.route('/', protectedUnitOccupancyBatchRoute);
app.route('/', protectedUnitVisibilityRoute);
app.route('/', protectedUnitCalendarSyncStatusRoute);
app.route('/', protectedUnitStatsRoute);
app.route('/', protectedPatchUnitRoute);
app.route('/', protectedDeleteUnitRoute);
app.route('/', protectedGetCommonAreasRoute);
app.route('/', protectedCreateCommonAreaRoute);
app.route('/', protectedPatchCommonAreaRoute);
app.route('/', protectedDeleteCommonAreaRoute);
for (const route of protectedUnitCalendarExportRoutes) app.route('/', route);
app.route('/', protectedUnitCalendarConnectIcalRoute);
app.route('/', protectedUnitCalendarConnectGoogleRoute);
app.route('/', protectedUnitCalendarGoogleCalendarsRoute);
app.route('/', protectedUnitCalendarGoogleSelectRoute);
app.route('/', protectedUnitCalendarSyncRoute);
app.route('/', protectedUnitCalendarDisconnectRoute);
for (const route of protectedConversionRoutes) app.route('/', route);

export { app as protectedAccommodationUnitRoutes };
