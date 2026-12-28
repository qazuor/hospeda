/**
 * The owner's routes for the units of a complex or hotel (HOS-55).
 *
 * Literal paths go BEFORE the ones with a parameter: `/unit-groups/order` before
 * `/unit-groups/:groupId`, and any `/units/<word>` before `/units/:unitId`.
 */
import { createRouter } from '../../../../utils/create-app';
import { protectedUnitCalendarExportRoutes } from './calendarExport';
import { protectedGetUnitsRoute } from './getUnits';
import {
    protectedCreateUnitGroupRoute,
    protectedPatchUnitGroupRoute,
    protectedReorderUnitGroupsRoute,
    protectedSetUnitNounRoute
} from './unitGroups';
import { protectedAddUnitsRoute, protectedPatchUnitRoute } from './units';

const app = createRouter();

app.route('/', protectedGetUnitsRoute);
app.route('/', protectedSetUnitNounRoute);
app.route('/', protectedCreateUnitGroupRoute);
app.route('/', protectedReorderUnitGroupsRoute);
app.route('/', protectedPatchUnitGroupRoute);
app.route('/', protectedAddUnitsRoute);
app.route('/', protectedPatchUnitRoute);
for (const route of protectedUnitCalendarExportRoutes) app.route('/', route);

export { app as protectedAccommodationUnitRoutes };
