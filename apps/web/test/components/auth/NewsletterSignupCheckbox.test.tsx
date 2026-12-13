/**
 * @file NewsletterSignupCheckbox.test.tsx
 * @description HOS-2977: markup contract of the shared newsletter opt-in
 * (kit checkbox, label association, no privacy link or legal text of its own).
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NewsletterSignupCheckbox } from '../../../src/components/auth/NewsletterSignupCheckbox';

const LABEL = 'Quiero recibir novedades por email';

describe('NewsletterSignupCheckbox', () => {
    it('renders a checked checkbox named newsletterOptIn, labelled by its text', () => {
        render(
            <NewsletterSignupCheckbox
                locale="es"
                checked
                onChange={vi.fn()}
            />
        );

        const input = screen.getByRole('checkbox', { name: LABEL });
        expect(input).toBeChecked();
        expect(input).toHaveAttribute('name', 'newsletterOptIn');
        expect(input.closest('label')).toHaveTextContent(LABEL);
    });

    it('does not render a privacy link or repeat legal text', () => {
        render(
            <NewsletterSignupCheckbox
                locale="es"
                checked
                onChange={vi.fn()}
            />
        );

        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.queryByText(/Política de privacidad/)).toBeNull();
        expect(screen.getAllByText(LABEL)).toHaveLength(1);
    });

    it('reports the new value on toggle', () => {
        const onChange = vi.fn();
        render(
            <NewsletterSignupCheckbox
                locale="es"
                checked
                onChange={onChange}
            />
        );

        fireEvent.click(screen.getByRole('checkbox', { name: LABEL }));

        expect(onChange).toHaveBeenCalledWith(false);
    });

    it('disables the input when disabled', () => {
        render(
            <NewsletterSignupCheckbox
                locale="es"
                checked
                disabled
                onChange={vi.fn()}
            />
        );

        expect(screen.getByRole('checkbox', { name: LABEL })).toBeDisabled();
    });
});
