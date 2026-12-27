import { useTranslations } from '@repo/i18n';
import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LocaleSettledGate } from '@/components/layout/LocaleSettledGate';
import { AdminLocaleProvider } from '@/contexts/admin-locale-context';

const profile = vi.hoisted(() => ({ settings: { languageAdmin: 'en' } }));
vi.mock('@/env', () => ({ env: { VITE_DEFAULT_LOCALE: 'en' } }));
vi.mock('@/hooks/use-user-profile', () => ({
    useUserProfile: () => ({ data: profile, isPending: true })
}));

function Probe() {
    const { t, locale } = useTranslations();
    return <p lang={locale}>{t('ui.pages.mySettings')}</p>;
}

it.each(['en', 'pt'])('renders Spanish immediately for an account set to %s', (language) => {
    profile.settings.languageAdmin = language;
    const panel = (
        <AdminLocaleProvider>
            <LocaleSettledGate>
                <Probe />
            </LocaleSettledGate>
        </AdminLocaleProvider>
    );

    expect(renderToString(panel)).toContain('<p lang="es">Mi Configuración</p>');
    render(panel);
    expect(screen.getByText('Mi Configuración')).toHaveAttribute('lang', 'es');
    expect(screen.queryByTestId('locale-pending')).not.toBeInTheDocument();
});
