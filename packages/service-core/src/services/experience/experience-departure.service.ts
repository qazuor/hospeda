import {
    type DrizzleClient,
    ExperienceDepartureModel,
    type ExperienceDepartureRow,
    ExperienceGuideModel,
    ExperienceReservationModel,
    type ExperienceReservationRecord,
    experienceModel,
    withTransaction
} from '@repo/db';
import {
    AdminExperienceDepartureCancelSchema,
    type AdminExperienceDepartures,
    EXPERIENCE_RESERVATION_REASONS,
    type ExperienceDepartureCreate,
    ExperienceDepartureCreateSchema,
    ExperienceDepartureParamsSchema,
    ExperienceDepartureParentSchema,
    type ExperienceDeparturePatch,
    ExperienceDeparturePatchSchema,
    type ExperienceDepartureRepeat,
    type ExperienceDepartureRepeatResult,
    ExperienceDepartureRepeatSchema,
    type OwnerExperienceDepartures,
    PermissionEnum,
    PublicationStatusEnum,
    type PublicExperienceDepartures,
    ServiceErrorCode,
    VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS,
    VENUE_RESERVATION_RESPONSE_WINDOW_HOURS
} from '@repo/schemas';
import { BaseCrudService } from '../../base/base.crud.service';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { departureStatusFor, hasBookingLead } from '../experience-reservation/rules';
import { remainingSeats } from './experience-departure.capacity';
import { hasStarted, refuseStarted } from './experience-departure.past';
import { weeklyCopies } from './experience-departure.repeat';
import { guideProjection } from './experience-guide.service';

/** Commercial authorization adapter, composed at the API boundary. */
export interface ExperienceDepartureGate {
    enforce(input: { userId: string; count?: () => Promise<number> }): Promise<void>;
    allowance(input: { userId: string }): Promise<{ enabled: boolean; limit: number | null }>;
}

type ListingInput = { actor: Actor; experienceId: string };
type DepartureInput = ListingInput & { departureId: string };
type OwnerDeparture = Omit<OwnerExperienceDepartures['items'][number], 'confirmed' | 'pending'>;

/**
 * Why this caller may not make an edit that reaches travellers: an operator inside
 * a customer's account who has not confirmed, or whose account is unclaimed.
 */
export type NotifyingEditRefusal = 'ACT_AS_CONFIRMATION_REQUIRED' | 'ACCOUNT_UNCLAIMED';

/** What a staff cancellation leaves to be mailed. */
export interface StaffDepartureCancellation {
    readonly experience: {
        readonly id: string;
        readonly name: string;
        readonly ownerId: string | null;
    };
    readonly startsAt: Date;
    readonly cancelled: readonly ExperienceReservationRecord[];
}

/** Travellers a departure edit must tell (mails are sent at the API boundary). */
export interface DepartureEditNotices {
    readonly cancelled: readonly ExperienceReservationRecord[];
    readonly rescheduled: readonly ExperienceReservationRecord[];
}

const ownerProjection = ({
    id,
    startsAt,
    status,
    capacity,
    notes,
    guideId
}: ExperienceDepartureRow): OwnerDeparture => ({
    id,
    startsAt: startsAt.toISOString(),
    status,
    capacity,
    notes,
    guideId
});

const counts = (row: { startsAt: Date; status: OwnerDeparture['status'] }, now: Date) =>
    row.startsAt > now && row.status !== 'CANCELLED';

function notFound(entityName: string): never {
    throw new ServiceError(ServiceErrorCode.NOT_FOUND, entityNotFoundError({ entityName }).message);
}

/** Parent-scoped owner CRUD and public reads for informative departures. */
export class ExperienceDepartureService extends BaseCrudService<
    ExperienceDepartureRow,
    ExperienceDepartureModel,
    typeof ExperienceDepartureCreateSchema,
    typeof ExperienceDeparturePatchSchema,
    typeof ExperienceDepartureParentSchema
> {
    protected readonly createSchema = ExperienceDepartureCreateSchema;
    protected readonly updateSchema = ExperienceDeparturePatchSchema;
    protected readonly searchSchema = ExperienceDepartureParentSchema;

    constructor(
        config: ServiceConfig,
        private readonly gate: ExperienceDepartureGate,
        protected readonly model = new ExperienceDepartureModel(),
        private readonly guides = new ExperienceGuideModel(),
        private readonly reservations = new ExperienceReservationModel()
    ) {
        super(config, 'experienceDeparture');
    }

    // Generic CRUD is not an entry point: all operations must carry the parent scope.
    protected getDefaultListRelations() {
        return {};
    }
    protected _canCreate(): never {
        return this.deny();
    }
    protected _canUpdate(): never {
        return this.deny();
    }
    protected _canSoftDelete(): never {
        return this.deny();
    }
    protected _canHardDelete(): never {
        return this.deny();
    }
    protected _canRestore(): never {
        return this.deny();
    }
    protected _canView(actor: Actor): void {
        // Unscoped reads by id are staff-only; owners read through the parent-scoped listOwn.
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_VIEW_ALL)) this.deny();
    }
    protected _canList(): never {
        return this.deny();
    }
    protected _canSearch(): never {
        return this.deny();
    }
    protected _canCount(): never {
        return this.deny();
    }
    protected _canUpdateVisibility(): never {
        return this.deny();
    }
    protected async _executeSearch(): Promise<never> {
        return this.deny();
    }
    protected async _executeCount(): Promise<never> {
        return this.deny();
    }

    /**
     * Departures have no free-text surface: every generic list or search entry
     * point is denied and reads are scoped to a parent experience. Declaring no
     * columns is an explicit decision (see `DECLARED_EXCEPTIONS` in the
     * searchable-columns guard), not an inherited `['name']` the table lacks.
     */
    protected override getSearchableColumns(): string[] {
        return [];
    }

    private deny(): never {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Departure operations require an experience scope'
        );
    }

    private async assertOwner({ actor, experienceId, tx }: ListingInput & { tx?: DrizzleClient }) {
        if (!actor.id || actor.id === '00000000-0000-4000-8000-000000000000') {
            throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
        }
        const listing = await experienceModel.findOne(
            { id: experienceId, ownerId: actor.id, deletedAt: null },
            tx
        );
        if (!listing) notFound('experience');
    }

    /** A guide of somebody else (or deleted) does not exist for this owner. */
    private async assertOwnGuide({
        actor,
        guideId,
        tx
    }: {
        actor: Actor;
        guideId: string | null | undefined;
        tx: DrizzleClient;
    }) {
        if (!guideId) return;
        const guide = await this.guides.findOne(
            { id: guideId, ownerId: actor.id, deletedAt: null },
            tx
        );
        if (!guide) notFound('experienceGuide');
    }

    /** Lists non-deleted owner records and the live owner-wide quota. */
    listOwn(input: ListingInput): Promise<ServiceOutput<OwnerExperienceDepartures>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listOwn',
            input,
            schema: ExperienceDepartureParentSchema,
            execute: async ({ experienceId }, actor) => {
                await this.assertOwner({ actor, experienceId });
                const [items, count, allowance] = await Promise.all([
                    this.model.listForExperience({ experienceId }),
                    this.model.countForOwner({ ownerId: actor.id, now: new Date() }),
                    this.gate.allowance({ userId: actor.id })
                ]);
                const tallies = await this.reservations.tallies({
                    departureIds: items.map((item) => item.id)
                });
                return {
                    ...allowance,
                    count,
                    items: items.map((item) => ({
                        ...ownerProjection(item),
                        confirmed: tallies.get(item.id)?.confirmed ?? 0,
                        pending: tallies.get(item.id)?.pending ?? 0
                    }))
                };
            }
        });
    }

    /** Staff: every non-deleted departure of an experience, cancelled and past included. */
    listForAdmin(input: ListingInput): Promise<ServiceOutput<AdminExperienceDepartures>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listForAdmin',
            input,
            schema: ExperienceDepartureParentSchema,
            execute: async ({ experienceId }, actor) => {
                const listing = await this.assertStaff({
                    actor,
                    experienceId,
                    permission: PermissionEnum.EXPERIENCE_VIEW_ALL
                });
                const rows = await this.model.listForExperience({ experienceId });
                const guideIds = rows.flatMap((row) => row.guideId ?? []);
                const [tallies, guides] = await Promise.all([
                    this.reservations.tallies({ departureIds: rows.map((row) => row.id) }),
                    listing.ownerId && guideIds.length > 0
                        ? this.guides.listByIds({ ids: guideIds, ownerId: listing.ownerId })
                        : []
                ]);
                const names = new Map(guides.map((guide) => [guide.id, guide.name]));
                return {
                    items: rows.map((row) => ({
                        ...ownerProjection(row),
                        guideName: (row.guideId && names.get(row.guideId)) || null,
                        confirmed: tallies.get(row.id)?.confirmed ?? 0,
                        pending: tallies.get(row.id)?.pending ?? 0
                    }))
                };
            }
        });
    }

    /**
     * Staff cancellation, with the same effect as the owner's: the departure and
     * its live reservations are cancelled under the departure lock. The reason
     * is stored on each reservation. Returns what the mails need.
     */
    cancelByStaff(
        input: DepartureInput & { reason: string }
    ): Promise<ServiceOutput<StaffDepartureCancellation>> {
        return this.runWithLoggingAndValidation({
            methodName: 'cancelByStaff',
            input,
            privateLogInput: { experienceId: input.experienceId, departureId: input.departureId },
            // The result carries each traveller's contact data: log counts only.
            logOutput: ({ cancelled }) => ({ cancelled: cancelled.length }),
            schema: ExperienceDepartureParamsSchema.extend({
                reason: AdminExperienceDepartureCancelSchema.shape.reason
            }),
            execute: async ({ experienceId, departureId, reason }, actor) =>
                withTransaction(async (tx) => {
                    const listing = await this.assertStaff({
                        actor,
                        experienceId,
                        permission: PermissionEnum.EXPERIENCE_EDIT_ALL,
                        tx
                    });
                    const where = { id: departureId, experienceId, deletedAt: null };
                    await this.reservations.lockDeparture({ departureId, tx });
                    const existing = await this.model.findOne(where, tx);
                    if (!existing) notFound('experienceDeparture');
                    if (existing.status === 'CANCELLED') {
                        const code = EXPERIENCE_RESERVATION_REASONS.INVALID_TRANSITION;
                        throw new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            'The departure is already cancelled',
                            { reason: code },
                            code
                        );
                    }
                    const now = new Date();
                    if (hasStarted({ startsAt: existing.startsAt, now })) refuseStarted();
                    await this.model.update(
                        where,
                        { status: 'CANCELLED', updatedById: actor.id, updatedAt: now },
                        tx
                    );
                    const ids = await this.reservations.cancelLiveForDeparture({
                        departureId,
                        actorId: actor.id,
                        note: reason,
                        now,
                        tx
                    });
                    return {
                        experience: {
                            id: listing.id,
                            name: listing.name,
                            ownerId: listing.ownerId ?? null
                        },
                        startsAt: existing.startsAt,
                        cancelled: await this.reservations.listRecords({ ids, tx })
                    };
                })
        });
    }

    private async assertStaff({
        actor,
        experienceId,
        permission,
        tx
    }: ListingInput & { permission: PermissionEnum; tx?: DrizzleClient }) {
        if (!hasPermission(actor, permission)) this.deny();
        const listing = await experienceModel.findOne({ id: experienceId, deletedAt: null }, tx);
        if (!listing) notFound('experience');
        return listing;
    }

    /** Creates one outing, reserving a quota slot only if it will count. */
    createOwn(
        input: ListingInput & { data: ExperienceDepartureCreate }
    ): Promise<ServiceOutput<OwnerDeparture>> {
        return this.runWithLoggingAndValidation({
            methodName: 'createOwn',
            input,
            privateLogInput: { experienceId: input.experienceId },
            schema: ExperienceDepartureParentSchema.extend({ data: this.createSchema }),
            execute: async ({ experienceId, data }, actor) =>
                withTransaction(async (tx) => {
                    await this.assertOwner({ actor, experienceId, tx });
                    await this.model.lockOwner({ ownerId: actor.id, tx });
                    await this.assertOwnGuide({ actor, guideId: data.guideId, tx });
                    const row = {
                        ...data,
                        startsAt: new Date(data.startsAt),
                        status: data.status ?? 'SCHEDULED',
                        manuallyFull: data.status === 'FULL'
                    } as const;
                    const now = new Date();
                    await this.gate.enforce({
                        userId: actor.id,
                        count: counts(row, now)
                            ? async () =>
                                  1 +
                                  (await this.model.countForOwner({ ownerId: actor.id, now, tx }))
                            : undefined
                    });
                    return ownerProjection(
                        await this.model.create(
                            { ...row, experienceId, createdById: actor.id, updatedById: actor.id },
                            tx
                        )
                    );
                })
        });
    }

    /** Updates one outing; only a transition into a counted state spends a slot. */
    patchOwn(
        input: DepartureInput & {
            data: ExperienceDeparturePatch;
            /** Refuses a cancellation or a move that would reach live reservations. */
            notifyingRefusal?: NotifyingEditRefusal;
        }
    ): Promise<ServiceOutput<OwnerDeparture & { notices?: DepartureEditNotices }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'patchOwn',
            input,
            privateLogInput: { experienceId: input.experienceId, departureId: input.departureId },
            // The notices carry each traveller's contact data: log counts only.
            logOutput: ({ notices }) => ({
                cancelled: notices?.cancelled.length ?? 0,
                rescheduled: notices?.rescheduled.length ?? 0
            }),
            schema: ExperienceDepartureParamsSchema.extend({ data: this.updateSchema }),
            execute: async ({ experienceId, departureId, data }, actor) =>
                withTransaction(async (tx) => {
                    await this.assertOwner({ actor, experienceId, tx });
                    await this.model.lockOwner({ ownerId: actor.id, tx });
                    const where = { id: departureId, experienceId, deletedAt: null };
                    // Row lock: reservation writes queue behind this edit and vice versa.
                    const locked = await this.reservations.lockDeparture({ departureId, tx });
                    const existing = locked && (await this.model.findOne(where, tx));
                    if (!existing) notFound('experienceDeparture');
                    await this.assertOwnGuide({ actor, guideId: data.guideId, tx });
                    const { startsAt, ...rest } = data;
                    const patch = {
                        ...rest,
                        ...(startsAt ? { startsAt: new Date(startsAt) } : {})
                    };
                    const next = {
                        startsAt: patch.startsAt ?? existing.startsAt,
                        status: patch.status ?? existing.status
                    };
                    const now = new Date();
                    const moving = next.startsAt.getTime() !== existing.startsAt.getTime();
                    const rewrites =
                        moving ||
                        (next.status === 'CANCELLED' && existing.status !== 'CANCELLED') ||
                        (patch.capacity !== undefined && patch.capacity !== existing.capacity);
                    if (rewrites && hasStarted({ startsAt: existing.startsAt, now })) {
                        refuseStarted();
                    }
                    if (!counts(existing, now) && counts(next, now)) {
                        await this.gate.enforce({
                            userId: actor.id,
                            count: async () =>
                                1 + (await this.model.countForOwner({ ownerId: actor.id, now, tx }))
                        });
                    }
                    const tallies = await this.reservations.tallies({
                        departureIds: [departureId],
                        tx
                    });
                    const confirmed = tallies.get(departureId)?.confirmed ?? 0;
                    const capacity =
                        patch.capacity === undefined ? existing.capacity : patch.capacity;
                    const cancelling = next.status === 'CANCELLED';
                    const notifies = cancelling ? existing.status !== 'CANCELLED' : moving;
                    const refusal = input.notifyingRefusal;
                    if (refusal && notifies && tallies.has(departureId)) {
                        throw new ServiceError(
                            refusal === 'ACCOUNT_UNCLAIMED'
                                ? ServiceErrorCode.FORBIDDEN
                                : ServiceErrorCode.ALREADY_EXISTS,
                            'This change reaches travellers and needs the customer or a confirmation',
                            { reason: refusal },
                            refusal
                        );
                    }
                    if (
                        !cancelling &&
                        patch.capacity !== undefined &&
                        capacity !== null &&
                        capacity < confirmed
                    ) {
                        const reason = EXPERIENCE_RESERVATION_REASONS.CAPACITY_BELOW_CONFIRMED;
                        throw new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            'The capacity is below the confirmed seats',
                            { reason, confirmed },
                            reason
                        );
                    }
                    // The manual mark changes only when the owner sends a different status.
                    const manuallyFull =
                        patch.status === undefined || patch.status === existing.status
                            ? existing.manuallyFull
                            : patch.status === 'FULL';
                    const status = departureStatusFor({
                        cancelled: cancelling,
                        manuallyFull,
                        capacity,
                        confirmed: cancelling ? 0 : confirmed
                    });
                    const updated = await this.model.update(
                        where,
                        { ...patch, status, manuallyFull, updatedById: actor.id, updatedAt: now },
                        tx
                    );
                    if (!updated) notFound('experienceDeparture');
                    let cancelledIds: string[] = [];
                    let rescheduled: ExperienceReservationRecord[] = [];
                    if (cancelling) {
                        cancelledIds = await this.reservations.cancelLiveForDeparture({
                            departureId,
                            actorId: actor.id,
                            note: null,
                            now,
                            tx
                        });
                    } else if (updated.startsAt.getTime() !== existing.startsAt.getTime()) {
                        await this.reservations.moveDeadlines({
                            departureId,
                            startsAt: updated.startsAt,
                            responseHours: VENUE_RESERVATION_RESPONSE_WINDOW_HOURS,
                            beforeStartHours: VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS,
                            tx
                        });
                        rescheduled = (
                            await this.reservations.listRecords({ departureId, tx })
                        ).filter(
                            ({ reservation }) =>
                                reservation.status === 'REQUESTED' ||
                                reservation.status === 'CONFIRMED'
                        );
                    }
                    const cancelled = await this.reservations.listRecords({
                        ids: cancelledIds,
                        tx
                    });
                    const view = ownerProjection(updated);
                    return cancelled.length + rescheduled.length === 0
                        ? view
                        : { ...view, notices: { cancelled, rescheduled } };
                })
        });
    }

    /**
     * Copies a departure every 7 days up to `until` (Argentina calendar,
     * inclusive, at most {@link MAX_WEEKLY_COPIES}). Creates, in date order, the
     * copies that fit under the owner-wide allowance and reports the rest.
     * Copies are independent rows: capacity, guide and notes travel, the FULL
     * mark and reservations do not.
     */
    repeatOwn(
        input: DepartureInput & { data: ExperienceDepartureRepeat }
    ): Promise<ServiceOutput<ExperienceDepartureRepeatResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'repeatOwn',
            input,
            schema: ExperienceDepartureParamsSchema.extend({
                data: ExperienceDepartureRepeatSchema
            }),
            execute: async ({ experienceId, departureId, data }, actor) =>
                withTransaction(async (tx) => {
                    await this.assertOwner({ actor, experienceId, tx });
                    await this.model.lockOwner({ ownerId: actor.id, tx });
                    const source = await this.model.findOne(
                        { id: departureId, experienceId, deletedAt: null },
                        tx
                    );
                    if (!source) notFound('experienceDeparture');
                    await this.gate.enforce({ userId: actor.id });
                    if (source.status === 'CANCELLED') {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'A cancelled departure cannot be repeated',
                            undefined,
                            'DEPARTURE_CANCELLED'
                        );
                    }
                    const now = new Date();
                    const taken = await this.model.listLiveStartTimes({ experienceId, tx });
                    const { fresh, duplicates } = weeklyCopies({
                        from: source.startsAt,
                        until: data.until,
                        now,
                        taken
                    });
                    const [{ limit }, held] = await Promise.all([
                        this.gate.allowance({ userId: actor.id }),
                        this.model.countForOwner({ ownerId: actor.id, now, tx })
                    ]);
                    const room = limit === null ? fresh.length : Math.max(0, limit - held);
                    const creating = fresh.slice(0, room);
                    for (const startsAt of creating) {
                        await this.model.create(
                            {
                                experienceId,
                                startsAt,
                                capacity: source.capacity,
                                guideId: source.guideId,
                                notes: source.notes,
                                status: 'SCHEDULED',
                                createdById: actor.id,
                                updatedById: actor.id
                            },
                            tx
                        );
                    }
                    return {
                        created: creating.length,
                        skippedByLimit: fresh.length - creating.length,
                        skippedDuplicate: duplicates
                    };
                })
        });
    }

    /** Soft deletes an outing, regardless of remaining allowance. */
    deleteOwn(input: DepartureInput): Promise<ServiceOutput<{ deleted: true }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'deleteOwn',
            input,
            schema: ExperienceDepartureParamsSchema,
            execute: async ({ experienceId, departureId }, actor) =>
                withTransaction(async (tx) => {
                    await this.assertOwner({ actor, experienceId, tx });
                    await this.model.lockOwner({ ownerId: actor.id, tx });
                    const locked = await this.reservations.lockDeparture({ departureId, tx });
                    // A started departure is deletable with its reservations: the delete
                    // is soft and they keep their status and stay readable. No mails.
                    if (locked && !hasStarted({ startsAt: locked.startsAt, now: new Date() })) {
                        const tallies = await this.reservations.tallies({
                            departureIds: [departureId],
                            tx
                        });
                        const owned = await this.model.findOne(
                            { id: departureId, experienceId },
                            tx
                        );
                        if (owned && tallies.has(departureId)) {
                            const reason = EXPERIENCE_RESERVATION_REASONS.HAS_ACTIVE_RESERVATIONS;
                            throw new ServiceError(
                                ServiceErrorCode.ALREADY_EXISTS,
                                'Cancel the departure before deleting it',
                                { reason },
                                reason
                            );
                        }
                    }
                    const deleted = await this.model.softDelete(
                        { id: departureId, experienceId, deletedAt: null },
                        actor.id,
                        tx
                    );
                    if (!deleted) notFound('experienceDeparture');
                    return { deleted: true } as const;
                })
        });
    }

    /** Public, session-independent read. Cancelled rows and private notes are omitted. */
    listUpcoming(
        input: ListingInput,
        options: {
            /** Only the preview link read passes `true` (HOS-354), after validating its link. */
            readonly includeUnpublished?: boolean;
        } = {}
    ): Promise<ServiceOutput<PublicExperienceDepartures>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listUpcoming',
            input,
            schema: ExperienceDepartureParentSchema,
            execute: async ({ experienceId }) => {
                const listing = await experienceModel.findOne({
                    id: experienceId,
                    deletedAt: null,
                    ...(options.includeUnpublished
                        ? {}
                        : { publicationStatus: PublicationStatusEnum.PUBLISHED })
                });
                if (!listing) notFound('experience');
                const { enabled, limit } = await this.gate.allowance({ userId: listing.ownerId });
                if (!enabled || limit === 0) return { items: [] };
                const now = new Date();
                const rows = await this.model.listUpcoming({
                    experienceId,
                    ownerId: listing.ownerId,
                    now,
                    limit
                });
                const tallies = await this.reservations.tallies({
                    departureIds: rows.map((row) => row.id)
                });
                const guides = new Map(
                    (
                        await this.guides.listByIds({
                            ids: rows.flatMap((row) => (row.guideId ? [row.guideId] : [])),
                            ownerId: listing.ownerId
                        })
                    ).map((guide) => {
                        const { id, ...shown } = guideProjection(guide);
                        return [id, shown] as const;
                    })
                );
                return {
                    items: rows.flatMap(({ id, startsAt, capacity, status, guideId }) =>
                        status === 'CANCELLED'
                            ? []
                            : [
                                  {
                                      id,
                                      startsAt: startsAt.toISOString(),
                                      capacity,
                                      status,
                                      guide: (guideId && guides.get(guideId)) || null,
                                      bookable:
                                          listing.acceptsReservations === true &&
                                          status === 'SCHEDULED' &&
                                          hasBookingLead({ now, startsAt }),
                                      ...remainingSeats({
                                          capacity,
                                          confirmed: tallies.get(id)?.confirmed ?? 0,
                                          status
                                      })
                                  }
                              ]
                    )
                };
            }
        });
    }
}
