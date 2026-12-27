import type { Accommodation } from '@repo/schemas';
import type { Actor } from '../../types';
import { checkAction15CanUpdate, checkCanUpdate } from './accommodation.permissions';

/**
 * Checks if an actor may write the CONTENT of an accommodation: the row, its FAQ, media, IA data
 * and unit groups. An explicitly authorized action 15 passes (ACC:15, HOS-1493); otherwise it is
 * {@link checkCanUpdate}. Never use it for the visibility, which action 15 does not open.
 *
 * @param actor The actor performing the action.
 * @param entity The accommodation entity whose content is written.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanEditContent(actor: Actor, entity: Pick<Accommodation, 'ownerId'>): void {
    if (checkAction15CanUpdate(actor, entity)) return;
    checkCanUpdate(actor, entity);
}
