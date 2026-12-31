/** Supplies mock HTTP responses to the real route migration suite. */
export async function adminFetch({ url }: { readonly url: string }) {
    const { pathname } = new URL(url, 'https://example.test');
    const example = {
        id: 'example',
        name: 'Example record',
        displayName: 'Example record',
        placeName: 'Example record',
        title: 'Example record',
        label: 'Example record',
        slug: 'example',
        createdAt: '2026-01-01T00:00:00Z',
        targetUrl: 'https://example.test/',
        source: 'CUSTOM',
        isActive: true,
        renderOptions: {
            format: 'PNG',
            errorCorrectionLevel: 'M',
            size: null,
            margin: 4,
            foregroundColor: '#000000',
            backgroundColor: '#ffffff',
            centerLogo: false
        }
    };
    if (pathname === '/api/v1/admin/newsletter/schedules/example') {
        return Response.json({
            success: true,
            data: {
                schedule: {
                    ...example,
                    state: 'active',
                    frequency: 'daily',
                    timeOfDayMinutes: 540
                },
                version: {
                    id: example.id,
                    versionNumber: 1,
                    enabledLocales: ['es'],
                    contentType: 'offers'
                },
                bodies: []
            }
        });
    }
    if (pathname === '/api/v1/admin/direct-emails/example') {
        return Response.json({
            success: true,
            data: { ...example, recipients: [], bodyJson: null }
        });
    }
    if (pathname.endsWith('/platform-settings/announcements.global')) {
        return Response.json({
            success: true,
            data: {
                value: [
                    {
                        id: example.id,
                        text: { es: 'Hola', en: 'Hello', pt: 'Olá' },
                        variant: 'info',
                        dismissible: true
                    }
                ]
            }
        });
    }
    if (pathname.includes('/billing-permanent-grants/by-beneficiary/')) {
        const id = pathname.split('/').at(-1);
        return Response.json({
            success: true,
            data: {
                beneficiary: { type: 'user', id, status: 'missing', name: null, context: [] },
                grant: null
            }
        });
    }
    if (pathname.endsWith('/example/runs/example')) {
        return Response.json({ success: false }, { status: 404 });
    }
    if (pathname === '/api/v1/admin/ai/conversations/example') {
        return Response.json({ success: false }, { status: 404 });
    }
    if (pathname === '/api/v1/admin/feature-flags/example/audit') {
        return Response.json({ success: true, data: [] });
    }
    if (pathname === '/api/v1/admin/feature-flags/example') {
        return Response.json({
            success: true,
            data: {
                ...example,
                id: '10000000-0000-4000-8000-000000000001',
                key: example.id,
                description: 'Example flag',
                updatedAt: example.createdAt,
                createdById: null,
                updatedById: null
            }
        });
    }
    if (pathname === '/api/v1/admin/content-moderation/terms/example') {
        return Response.json({
            success: true,
            data: { ...example, term: example.id, severity: 0.5, kind: 'word' }
        });
    }
    if (pathname === '/api/v1/admin/content-moderation/thresholds') {
        return Response.json({
            success: true,
            data: {
                items: [{ ...example, context: 'default', pending: 0.4, reject: 0.8 }],
                pagination: { total: 1 }
            }
        });
    }
    if (pathname === '/api/v1/admin/cron') {
        return Response.json({ success: true, data: { jobs: [] } });
    }
    if (pathname === '/api/v1/admin/conversations/example') {
        return Response.json({
            success: true,
            data: {
                conversation: { ...example, guest: { name: example.name }, status: 'OPEN' },
                messages: []
            }
        });
    }
    if (pathname.endsWith('/example')) return Response.json({ success: true, data: example });
    if (pathname.endsWith('/example/tags')) return Response.json({ success: true, data: [] });
    return Response.json({
        success: true,
        data: {
            items: [],
            pagination: {
                page: 1,
                pageSize: 20,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    });
}
