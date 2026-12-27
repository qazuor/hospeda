/**
 * In-memory stand-ins for the venue reservation models (HOS-2275).
 *
 * The fake reservation model behaves like the table where it matters for the
 * rules under test:
 *
 * - `lockSetting` is a real per-venue mutex held until the surrounding fake
 *   transaction ends, like `SELECT ... FOR UPDATE`. Two concurrent `request`
 *   calls for one venue therefore queue on it.
 * - `sumHeldPeople` and `create` YIELD to the event loop before they answer, so
 *   an implementation that read the sum without the lock would interleave and
 *   oversell. That is what makes the concurrency test mean something.
 * - `transition` is a compare-and-set on the status, like the conditional UPDATE.
 */
import type { DrizzleClient } from '@repo/db';
import type {
    VenueBirthdayBenefit,
    VenueReservation,
    VenueReservationMember,
    VenueReservationSetting
} from '@repo/schemas';

/** One fake transaction: the locks it holds until it ends. */
export interface FakeTx {
    readonly releases: Array<() => void>;
}

const HOLDING = new Set(['REQUESTED', 'CONFIRMED', 'CHECKED_IN']);
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export class FakeReservationModel {
    readonly rows = new Map<string, VenueReservation>();
    private seq = 0;
    private readonly locks = new Map<string, Promise<void>>();

    constructor(readonly settings: Map<string, VenueReservationSetting>) {}

    async lockSetting({ venueId, tx }: { venueId: string; tx: FakeTx }) {
        const previous = this.locks.get(venueId) ?? Promise.resolve();
        let release!: () => void;
        const mine = new Promise<void>((resolve) => {
            release = resolve;
        });
        this.locks.set(
            venueId,
            previous.then(() => mine)
        );
        await previous;
        tx.releases.push(release);
        return this.settings.get(venueId) ?? null;
    }

    async sumHeldPeople({
        venueId,
        reservationDate
    }: {
        venueId: string;
        reservationDate: string;
    }) {
        await yieldToLoop();
        let total = 0;
        for (const row of this.rows.values()) {
            if (
                row.venueId === venueId &&
                row.reservationDate === reservationDate &&
                HOLDING.has(row.status) &&
                !row.deletedAt
            ) {
                total += row.partySize;
            }
        }
        return total;
    }

    async countPendingForUser({ userId, venueId }: { userId: string; venueId: string }) {
        return [...this.rows.values()].filter(
            (r) => r.userId === userId && r.venueId === venueId && r.status === 'REQUESTED'
        ).length;
    }

    async findActiveSlot(a: {
        userId: string;
        venueId: string;
        reservationDate: string;
        reservationTime: string;
    }) {
        return (
            [...this.rows.values()].find(
                (r) =>
                    r.userId === a.userId &&
                    r.venueId === a.venueId &&
                    r.reservationDate === a.reservationDate &&
                    r.reservationTime === a.reservationTime &&
                    HOLDING.has(r.status)
            ) ?? null
        );
    }

    async shortCodeExists({ shortCode }: { shortCode: string }) {
        return [...this.rows.values()].some((r) => r.shortCode === shortCode);
    }

    async create(data: Partial<VenueReservation>) {
        await yieldToLoop();
        const id = `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
        const row = {
            decidedAt: null,
            decidedById: null,
            decisionNote: null,
            checkedInAt: null,
            cancelledAt: null,
            anonymizedAt: null,
            deletedAt: null,
            groupName: null,
            groupInviteToken: null,
            groupInviteClosedAt: null,
            isBirthday: false,
            birthdayBenefitId: null,
            birthdayBenefitSnapshot: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
            id
        } as VenueReservation;
        this.rows.set(id, row);
        return row;
    }

    async findById(id: string) {
        return this.rows.get(id) ?? null;
    }

    async update({ id }: { id: string }, data: Partial<VenueReservation>) {
        const row = this.rows.get(id);
        if (!row) return null;
        Object.assign(row, data);
        return row;
    }

    async findByInviteToken({ token }: { token: string }) {
        await yieldToLoop();
        return (
            [...this.rows.values()].find((r) => r.groupInviteToken === token && !r.deletedAt) ??
            null
        );
    }

    /** `SELECT ... FOR UPDATE` on one reservation: a mutex held until the tx ends. */
    async lockReservationRow({ id, tx }: { id: string; tx: FakeTx }) {
        const key = `row:${id}`;
        const previous = this.locks.get(key) ?? Promise.resolve();
        let release!: () => void;
        const mine = new Promise<void>((resolve) => {
            release = resolve;
        });
        this.locks.set(
            key,
            previous.then(() => mine)
        );
        await previous;
        tx.releases.push(release);
        await yieldToLoop();
        const row = this.rows.get(id);
        return row && !row.deletedAt ? row : null;
    }

    async transition({
        id,
        from,
        to,
        set
    }: {
        id: string;
        from: readonly string[];
        to: string;
        set?: Partial<VenueReservation>;
    }) {
        const row = this.rows.get(id);
        if (!row || !from.includes(row.status)) return null;
        Object.assign(row, set ?? {}, { status: to });
        return row;
    }

    async expireOverdue({ now }: { now: Date }) {
        const moved: VenueReservation[] = [];
        for (const row of this.rows.values()) {
            if (row.status === 'REQUESTED' && row.expiresAt.getTime() <= now.getTime()) {
                row.status = 'EXPIRED' as VenueReservation['status'];
                moved.push(row);
            }
        }
        return moved;
    }

    async anonymizeOverdue({ cutoffDate, now }: { cutoffDate: string; now: Date }) {
        let count = 0;
        for (const row of this.rows.values()) {
            if (!row.anonymizedAt && row.reservationDate <= cutoffDate) {
                row.contactName = null;
                row.contactPhone = null;
                row.note = null;
                row.anonymizedAt = now;
                count++;
            }
        }
        return count;
    }

    async countNoShowsByUser({
        venueId,
        userIds
    }: {
        venueId: string;
        userIds: readonly string[];
    }) {
        const map = new Map<string, number>();
        for (const row of this.rows.values()) {
            if (
                row.venueId === venueId &&
                userIds.includes(row.userId) &&
                row.status === 'NO_SHOW' &&
                !row.anonymizedAt
            ) {
                map.set(row.userId, (map.get(row.userId) ?? 0) + 1);
            }
        }
        return map;
    }

    async countPendingByDate({ venueId, fromDate }: { venueId: string; fromDate: string }) {
        const counts = new Map<string, number>();
        for (const row of this.rows.values()) {
            if (
                row.venueId === venueId &&
                row.status === 'REQUESTED' &&
                row.reservationDate >= fromDate &&
                !row.deletedAt
            ) {
                counts.set(row.reservationDate, (counts.get(row.reservationDate) ?? 0) + 1);
            }
        }
        return [...counts]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, count]) => ({ date, count }));
    }

    async listForVenueDay({
        venueId,
        reservationDate,
        status
    }: {
        venueId: string;
        reservationDate: string;
        status?: string;
    }) {
        // Like the real query: earliest arrival first, then earliest request.
        return [...this.rows.values()]
            .filter(
                (r) =>
                    r.venueId === venueId &&
                    r.reservationDate === reservationDate &&
                    (!status || r.status === status)
            )
            .sort(
                (a, b) =>
                    a.reservationTime.localeCompare(b.reservationTime) ||
                    a.requestedAt.getTime() - b.requestedAt.getTime()
            );
    }

    async countConfirmedForVenue({ venueId }: { venueId: string }) {
        return [...this.rows.values()].filter(
            (r) => r.venueId === venueId && r.status === 'CONFIRMED' && !r.deletedAt
        ).length;
    }

    async listForUser({ userId }: { userId: string }) {
        return [...this.rows.values()].filter((r) => r.userId === userId);
    }
}

/** A fake transaction runner: releases every lock the callback took when it ends. */
export async function runInFakeTransaction<T>(fn: (tx: DrizzleClient) => Promise<T>): Promise<T> {
    const tx: FakeTx = { releases: [] };
    try {
        return await fn(tx as unknown as DrizzleClient);
    } finally {
        for (const release of tx.releases) release();
    }
}

/** A fake setting model backed by the same map the reservation model locks. */
export class FakeSettingModel {
    constructor(readonly settings: Map<string, VenueReservationSetting>) {}

    async findOne(where: { venueId: string }) {
        return this.settings.get(where.venueId) ?? null;
    }

    async create(data: Partial<VenueReservationSetting>) {
        const row = {
            id: crypto.randomUUID(),
            deletedAt: null,
            ...data
        } as VenueReservationSetting;
        this.settings.set(row.venueId, row);
        return row;
    }

    async update(where: { id: string }, data: Partial<VenueReservationSetting>) {
        const row = [...this.settings.values()].find((s) => s.id === where.id);
        if (!row) return null;
        Object.assign(row, data);
        return row;
    }
}

/** A fake member model. `countConfirmed` and `create` yield, so an unlocked join would oversell. */
export class FakeMemberModel {
    readonly rows = new Map<string, VenueReservationMember>();
    private seq = 0;

    constructor(
        private readonly reservations: FakeReservationModel,
        private readonly venueOf: (venueId: string) => { name: string; slug: string } | null
    ) {}

    private live(reservationId: string) {
        return [...this.rows.values()].filter(
            (m) => m.reservationId === reservationId && m.status === 'CONFIRMED' && !m.deletedAt
        );
    }

    async countConfirmed({ reservationId }: { reservationId: string }) {
        await yieldToLoop();
        return this.live(reservationId).length;
    }

    async countConfirmedByReservations({ reservationIds }: { reservationIds: readonly string[] }) {
        this.groupedQueries++;
        const map = new Map<string, number>();
        for (const id of reservationIds) {
            const total = this.live(id).length;
            if (total > 0) map.set(id, total);
        }
        return map;
    }

    /** How many grouped (batch) reads ran: the "ONE query, no N+1" assertion. */
    groupedQueries = 0;

    async listConfirmedByReservations({ reservationIds }: { reservationIds: readonly string[] }) {
        this.groupedQueries++;
        const map = new Map<string, VenueReservationMember[]>();
        for (const id of reservationIds) {
            const list = this.live(id);
            if (list.length > 0) map.set(id, list);
        }
        return map;
    }

    async findActiveByUserAndReservation({
        reservationId,
        userId
    }: {
        reservationId: string;
        userId: string;
    }) {
        return this.live(reservationId).find((m) => m.userId === userId) ?? null;
    }

    async create(data: Partial<VenueReservationMember>) {
        await yieldToLoop();
        const id = `00000000-0000-4000-9000-${String(++this.seq).padStart(12, '0')}`;
        const row = {
            leftAt: null,
            anonymizedAt: null,
            deletedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
            id
        } as VenueReservationMember;
        this.rows.set(id, row);
        return row;
    }

    async findById(id: string) {
        return this.rows.get(id) ?? null;
    }

    async updateStatus({
        id,
        to,
        now
    }: {
        id: string;
        to: VenueReservationMember['status'];
        now: Date;
    }) {
        const row = this.rows.get(id);
        if (!row || row.status !== 'CONFIRMED') return null;
        row.status = to;
        if (to === 'LEFT') row.leftAt = now;
        return row;
    }

    async cancelAllConfirmed({
        reservationId,
        to
    }: {
        reservationId: string;
        to: VenueReservationMember['status'];
        now: Date;
    }) {
        const moved = this.live(reservationId);
        for (const row of moved) row.status = to;
        return moved;
    }

    async listByUser({ userId }: { userId: string }) {
        return [...this.rows.values()]
            .filter((m) => m.userId === userId && !m.deletedAt)
            .map((m) => {
                const r = this.reservations.rows.get(m.reservationId);
                const venue = r ? this.venueOf(r.venueId) : null;
                return {
                    id: m.id,
                    status: m.status,
                    reservationId: m.reservationId,
                    groupName: r?.groupName ?? null,
                    reservationDate: r?.reservationDate ?? '',
                    reservationTime: r?.reservationTime ?? '',
                    reservationStatus: r?.status,
                    venueName: venue?.name ?? null,
                    venueSlug: venue?.slug ?? null
                };
            });
    }
}

/** A fake birthday benefit model (one row per venue, like the UNIQUE constraint). */
export class FakeBenefitModel {
    readonly rows = new Map<string, VenueBirthdayBenefit>();

    async findByVenueId({ venueId }: { venueId: string }) {
        const row = this.rows.get(venueId);
        return row && !row.deletedAt ? row : null;
    }

    async upsert({
        venueId,
        values
    }: {
        venueId: string;
        values: Partial<VenueBirthdayBenefit>;
        actorId?: string;
    }) {
        const existing = this.rows.get(venueId);
        const row = {
            id: existing?.id ?? crypto.randomUUID(),
            venueId,
            deletedAt: null,
            ...values
        } as VenueBirthdayBenefit;
        this.rows.set(venueId, row);
        return row;
    }

    async deactivate({ venueId }: { venueId: string }) {
        const row = this.rows.get(venueId);
        if (!row) return null;
        row.isActive = false;
        return row;
    }
}
