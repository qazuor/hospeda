import es from '@repo/i18n/locales/es/conversations.json';
import { describe, expect, it } from 'vitest';
import { createConversationColumns } from '@/features/conversations/config/columns';

describe('createConversationColumns', () => {
    it('gives every column a header an operator can read, never the key', () => {
        const inbox = es.inbox as Record<string, unknown>;
        const t = (key: string) => inbox[key.replace('conversations.inbox.', '')] ?? key;

        const columns = createConversationColumns({ t: t as never });

        expect(columns.map(({ header }) => header)).toEqual([
            'Huésped',
            'Alojamiento',
            'Estado',
            'Sin leer',
            'Última actividad'
        ]);
    });
});
