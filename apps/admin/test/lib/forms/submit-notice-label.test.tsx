import { render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it } from 'vitest';
import { SubmitNotice } from '@/lib/forms';

function Editor() {
    const ref = useRef<HTMLFormElement>(null);
    return (
        <form ref={ref}>
            <SubmitNotice
                formRef={ref}
                errors={{ source: 'Falta' }}
            />
            <label>
                Versión retirada
                <select name="source">
                    <option>Elegí una versión</option>
                </select>
            </label>
        </form>
    );
}

it('names a field by its label, without the options of the select inside it (HOS-4619)', () => {
    render(<Editor />);

    expect(screen.getByRole('alert')).toHaveTextContent('Versión retirada');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Elegí una versión');
});
