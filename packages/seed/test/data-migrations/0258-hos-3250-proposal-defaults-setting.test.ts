import { CommercialProposalDefaultsSchema } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { ensureProposalDefaultsSetting } from '../../src/data-migrations/0258-hos-3250-proposal-defaults-setting.js';

/** The owner's Spanish text, literal. */
const OWNER_SPANISH =
    'Esta propuesta es válida hasta la fecha indicada. Los precios están expresados en pesos argentinos. Incluye únicamente lo detallado en este documento. El servicio se activa una vez registrado el primer pago y se renueva en cada período hasta que alguna de las partes lo cancele. Los cambios sobre lo acordado se realizan mediante una nueva propuesta. El precio se mantiene fijo durante los primeros 6 meses. Después puede revisarse cada 6 meses, con un aviso previo de al menos 30 días. Si el cliente no está de acuerdo con el nuevo valor, puede cancelar sin costo antes de que entre en vigencia. En los planes anuales, el precio no cambia durante el año ya pagado.';

/** A db whose insert returns `rows`, recording what was inserted. */
function fakeDb(rows: unknown[]) {
    const onConflictDoNothing = vi.fn(() => ({ returning: async () => rows }));
    const values = vi.fn((_row: { key: string; value: unknown }) => ({ onConflictDoNothing }));
    const db = { insert: () => ({ values }) };
    return {
        db: db as unknown as Parameters<typeof ensureProposalDefaultsSetting>[0]['db'],
        values,
        onConflictDoNothing
    };
}

describe('0258 commercial proposal defaults setting', () => {
    it('inserts 15 days and the owner text, valid for the schema', async () => {
        const { db, values } = fakeDb([{ key: 'commercial.proposalDefaults' }]);

        expect(await ensureProposalDefaultsSetting({ db })).toBe(true);

        const row = values.mock.calls[0]?.[0];
        expect(row?.key).toBe('commercial.proposalDefaults');
        const value = CommercialProposalDefaultsSchema.parse(row?.value);
        expect(value).toEqual(row?.value);
        expect(value.validityDays).toBe(15);
        expect(value.conditions.es).toBe(OWNER_SPANISH);
        expect(value.conditions.en).toMatch(/^This proposal is valid until the date shown\./);
        expect(value.conditions.pt).toMatch(/^Esta proposta é válida até a data indicada\./);
    });

    it('inserts only if absent: a stored value is never overwritten', async () => {
        const { db, onConflictDoNothing } = fakeDb([]);

        expect(await ensureProposalDefaultsSetting({ db })).toBe(false);
        expect(onConflictDoNothing).toHaveBeenCalledOnce();
    });
});
