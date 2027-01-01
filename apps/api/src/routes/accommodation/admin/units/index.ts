/**
 * The routes of the team for the units of any complex or hotel (HOS-55, U13.1).
 *
 * Literal paths go BEFORE the ones with a parameter: `/unit-groups/order` before
 * `/unit-groups/:groupId`, and any `/units/<word>` before `/units/:unitId`.
 *
 * Connecting an external calendar is not here: only its owner does it.
 */
import { createRouter } from '../../../../utils/create-app';
import {
    adminCreateCommonAreaRoute,
    adminDeleteCommonAreaRoute,
    adminGetCommonAreasRoute,
    adminPatchCommonAreaRoute
} from './commonAreas';
import {
    adminCreateUnitGroupRoute,
    adminDeleteUnitGroupRoute,
    adminPatchUnitGroupRoute,
    adminReorderUnitGroupsRoute,
    adminSetUnitNounRoute
} from './unitGroups';
import {
    adminAddUnitGroupPhotoRoute,
    adminGetUnitGroupPhotosRoute,
    adminReorderUnitGroupPhotosRoute
} from './unitMedia';
import { adminUnitOccupancyBatchRoute } from './unitOccupancy';
import {
    adminAddUnitsRoute,
    adminDeleteUnitRoute,
    adminGetUnitsRoute,
    adminPatchUnitRoute,
    adminUnitVisibilityRoute
} from './units';

const app = createRouter();

app.route('/', adminGetUnitsRoute);
app.route('/', adminSetUnitNounRoute);
app.route('/', adminCreateUnitGroupRoute);
app.route('/', adminReorderUnitGroupsRoute);
app.route('/', adminPatchUnitGroupRoute);
app.route('/', adminDeleteUnitGroupRoute);
app.route('/', adminGetUnitGroupPhotosRoute);
app.route('/', adminAddUnitGroupPhotoRoute);
app.route('/', adminReorderUnitGroupPhotosRoute);
app.route('/', adminAddUnitsRoute);
app.route('/', adminUnitOccupancyBatchRoute);
app.route('/', adminUnitVisibilityRoute);
app.route('/', adminPatchUnitRoute);
app.route('/', adminDeleteUnitRoute);
app.route('/', adminGetCommonAreasRoute);
app.route('/', adminCreateCommonAreaRoute);
app.route('/', adminPatchCommonAreaRoute);
app.route('/', adminDeleteCommonAreaRoute);

export { app as adminAccommodationUnitRoutes };
