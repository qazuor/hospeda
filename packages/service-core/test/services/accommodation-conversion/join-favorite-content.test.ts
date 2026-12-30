/** HOS-55 U13.11 — what a person wrote in repeated favourites is not lost when listings are joined. */
import { describe, expect, it } from 'vitest';
import { joinFavoriteContent } from '../../../src/services/accommodation-conversion/steps/move-favorites';

const none = { name: null, description: null, collectionId: null };
const note = (description: string | null) => ({ ...none, description });
const joined = (kept: string | null, ...repeated: (string | null)[]) =>
    joinFavoriteContent({ kept: note(kept), repeated: repeated.map(note) }).description;

describe('joinFavoriteContent', () => {
    it('takes only what the one that stays does not have', () => {
        const repeated = { name: 'Otra', description: 'Nota', collectionId: 'c2' };
        expect(joinFavoriteContent({ kept: none, repeated: [repeated] })).toEqual(repeated);
        expect(
            joinFavoriteContent({
                kept: { name: 'Mía', description: null, collectionId: 'c1' },
                repeated: [repeated]
            })
        ).toEqual({ name: 'Mía', description: 'Nota', collectionId: 'c1' });
        expect(
            joinFavoriteContent({ kept: { ...none, name: '  ' }, repeated: [repeated] }).name
        ).toBe('Otra');
    });

    it('takes each thing from the oldest that has it', () => {
        expect(
            joinFavoriteContent({
                kept: none,
                repeated: [
                    { ...none, name: 'Primera' },
                    { name: 'Segunda', description: null, collectionId: 'c2' }
                ]
            })
        ).toEqual({ name: 'Primera', description: null, collectionId: 'c2' });
    });

    it('joins the notes in order, with a blank line between them', () => {
        expect(joined('Una', 'Dos', null, 'Tres')).toBe('Una\n\nDos\n\nTres');
        expect(joined(null, 'Dos', 'Tres')).toBe('Dos\n\nTres');
    });

    it('does not say the same note twice', () => {
        expect(joined('Una', 'Una')).toBe('Una');
    });

    it('joins up to the 300 characters a note takes, and else keeps the one that stays', () => {
        const kept = 'a'.repeat(200);
        expect(joined(kept, 'b'.repeat(98))).toHaveLength(300);
        expect(joined(kept, 'b'.repeat(99))).toBe(kept);
        // One that does not fit does not stop a later one that does.
        expect(joined(kept, 'b'.repeat(99), 'c')).toBe(`${kept}\n\nc`);
    });
});
