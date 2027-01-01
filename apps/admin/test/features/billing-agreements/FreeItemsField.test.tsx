import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FreeItemsField } from '@/features/billing-agreements/components/wizard/FreeItemsField';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
function open(initial: string[] = []) {
    const changed = vi.fn();
    function Harness() {
        const [items, setItems] = useState(initial);
        return (
            <FreeItemsField
                items={items}
                onChange={(next) => {
                    changed(next);
                    setItems(next);
                }}
            />
        );
    }
    renderWithProviders(<Harness />);
    return changed;
}
describe('free items', () => {
    it('adds, edits, reorders and removes items in display order', () => {
        const changed = open(['Photo session', 'Newsletter']);
        fireEvent.click(screen.getByRole('button', { name: 'Subir beneficio 2' }));
        expect(changed).toHaveBeenLastCalledWith(['Newsletter', 'Photo session']);
        fireEvent.click(screen.getByRole('button', { name: 'Quitar beneficio 1' }));
        expect(changed).toHaveBeenLastCalledWith(['Photo session']);
        fireEvent.click(screen.getByRole('button', { name: 'Agregar beneficio' }));
        expect(screen.getByRole('alert')).toHaveTextContent('1 a 300');
        fireEvent.change(screen.getByLabelText('Beneficio 2'), { target: { value: 'Banner' } });
        expect(changed).toHaveBeenLastCalledWith(['Photo session', 'Banner']);
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    it('refuses a twenty-first item', () => {
        open(Array.from({ length: 20 }, (_, index) => `Item ${index}`));
        expect(screen.getByRole('button', { name: 'Agregar beneficio' })).toBeDisabled();
    });
    it('allows 300 characters and flags empty, whitespace and oversized items', () => {
        open(['x'.repeat(300)]);
        const input = screen.getByLabelText('Beneficio 1');
        expect(input).toHaveAttribute('maxlength', '300');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        for (const value of ['', '   ', 'x'.repeat(301)]) {
            fireEvent.change(input, { target: { value } });
            expect(screen.getByRole('alert')).toBeInTheDocument();
        }
    });
});
