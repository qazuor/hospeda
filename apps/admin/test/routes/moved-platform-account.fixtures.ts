import { PermissionEnum as P } from '@repo/schemas';

const panel = [P.ACCESS_PANEL_ADMIN];
const dashboard = '/pendientes';
const forbidden = '/auth/forbidden';
const flags = [P.FEATURE_FLAG_MANAGE];
const analytics = [P.ANALYTICS_VIEW];
const publicStats = [P.ANALYTICS_TRACKING_MODE_MANAGE];
const example = 'example';

type Screen = readonly [
    oldSegments: readonly string[],
    route: string,
    itemId: string,
    title: string,
    deniedPermissions: readonly P[],
    deniedPath?: string,
    query?: string,
    search?: Readonly<Record<string, string>>
];

/** The routes introduced by the platform, guest inquiry and account migration. */
const families = [
    [
        'F6.10b',
        'plataforma',
        [
            [
                ['platform', 'cache', 'revalidation'],
                '/cache/',
                'revalidation',
                'revalidation.title',
                [P.REVALIDATION_CONFIG_VIEW],
                dashboard
            ],
            [
                ['platform', 'configuration', 'seo'],
                '/seo',
                'seo',
                'admin-pages.titles.settingsSeo',
                [P.SETTINGS_GENERAL_VIEW]
            ],
            [
                ['platform', 'critical'],
                '/ajustes-criticos/',
                'critical-settings',
                'admin-pages.titles.settingsCritical',
                [P.SYSTEM_MAINTENANCE_MODE]
            ],
            [['platform', 'feature-flags'], '/flags/', 'feature-flags', 'Funciones (flags)', flags],
            [['platform', 'feature-flags', example], '/flags/$id', 'feature-flags', example, flags],
            [
                ['platform', 'feature-flags', example, 'edit'],
                '/flags/$id_/edit',
                'feature-flags',
                'admin-pages.featureFlags.form.edit',
                flags
            ],
            [
                ['platform', 'feature-flags', 'new'],
                '/flags/new',
                'feature-flags',
                'admin-pages.featureFlags.create',
                flags
            ]
        ]
    ],
    [
        'F6.10c',
        'clientes',
        [
            [
                ['analytics', 'business'],
                '/resumen',
                'analytics-business',
                'Resumen del negocio',
                [P.BILLING_SUBSCRIPTION_INSPECT]
            ]
        ]
    ],
    [
        'F6.10c',
        'plataforma',
        [
            [
                ['analytics', 'debug'],
                '/metricas/diagnostico',
                'debug',
                'admin-pages.titles.analyticsDebug',
                [P.DEBUG_TOOLS_ACCESS],
                dashboard
            ],
            [
                ['analytics', 'usage'],
                '/metricas/uso',
                'analytics-usage',
                'admin-pages.titles.analyticsUsage',
                analytics
            ],
            [
                ['analytics', 'views'],
                '/metricas/vistas',
                'analytics-views',
                'admin-pages.titles.analyticsViews',
                analytics
            ],
            [
                ['platform', 'public-stats'],
                '/estadisticas-publicas/',
                'public-stats',
                'Estadísticas públicas',
                publicStats
            ],
            [
                ['platform', 'public-stats', 'links'],
                '/estadisticas-publicas/enlaces',
                'public-stats-links',
                'admin-pages.publicStats.links.title',
                publicStats
            ]
        ]
    ],
    [
        'F6.10d',
        'plataforma',
        [
            [
                ['access', 'permissions'],
                '/permisos',
                'permisos',
                'admin-pages.titles.accessPermissions',
                [P.ACCESS_PERMISSIONS_MANAGE, P.PERMISSION_VIEW]
            ],
            [
                ['access', 'roles'],
                '/roles',
                'roles',
                'admin-pages.titles.accessRoles',
                [P.ACCESS_PERMISSIONS_MANAGE]
            ],
            [
                ['content', 'moderation-terms'],
                '/moderacion/terminos/',
                'mod-terms',
                'admin-entities.list.title',
                panel,
                forbidden,
                '?q=sample',
                { q: 'sample' }
            ],
            [
                ['content', 'moderation-terms', example],
                '/moderacion/terminos/$id',
                'mod-terms',
                example,
                [P.MODERATION_TERM_VIEW],
                dashboard
            ],
            [
                ['content', 'moderation-terms', example, 'edit'],
                '/moderacion/terminos/$id_/edit',
                'mod-terms',
                'content-moderation.terms.edit',
                [P.MODERATION_TERM_UPDATE],
                dashboard
            ],
            [
                ['content', 'moderation-terms', 'new'],
                '/moderacion/terminos/new',
                'mod-terms',
                'content-moderation.terms.create',
                [P.MODERATION_TERM_CREATE],
                dashboard
            ],
            [
                ['content', 'moderation-thresholds'],
                '/moderacion/umbrales/',
                'mod-thresholds',
                'content-moderation.thresholds.title',
                [P.MODERATION_THRESHOLD_VIEW],
                dashboard
            ]
        ]
    ],
    [
        'F6.11a',
        'pendientes',
        [
            [
                ['conversations'],
                '/consultas/',
                'conversations-inbox',
                'conversations.inbox.ownerInboxTitle',
                [P.CONVERSATION_VIEW_OWN, P.CONVERSATION_VIEW_ALL],
                forbidden,
                '?conversationStatus=PENDING_OWNER',
                { conversationStatus: 'PENDING_OWNER' }
            ],
            [
                ['conversations', example],
                '/consultas/$id',
                'conversations-inbox',
                'conversations.thread.title',
                panel
            ]
        ]
    ],
    [
        'F6.11c',
        'miCuenta',
        [
            [
                ['account', 'notifications'],
                '/notificaciones',
                'notificaciones',
                'ui.pages.mySettings',
                panel
            ],
            [
                ['account', 'preferences'],
                '/preferencias',
                'preferencias',
                'ui.pages.mySettings',
                panel
            ],
            [['account', 'profile'], '/perfil', 'mi-perfil', 'ui.pages.myProfile', panel],
            [
                ['account', 'security', 'change-password'],
                '/seguridad/cambiar-clave',
                'seguridad',
                'admin-pages.me.changePassword.title',
                panel
            ],
            [
                ['account', 'security'],
                '/seguridad/',
                'seguridad',
                'admin-pages.security.title',
                panel
            ],
            [['account', 'tags'], '/etiquetas', 'mis-tags', 'Mis Tags Personales', panel]
        ]
    ]
] satisfies readonly (readonly [string, string, readonly Screen[]])[];

export const platformAndAccountCases = families.flatMap(
    ([sheet, sectionId, screens]: readonly [string, string, readonly Screen[]]) =>
        screens.map(
            ([old, route, itemId, title, deniedPermissions, denied = forbidden, query, search]) => {
                const base = sectionId === 'miCuenta' ? 'cuenta' : sectionId;
                return {
                    sheet,
                    sectionId,
                    itemId,
                    title,
                    deniedPermissions,
                    denied,
                    query,
                    search,
                    oldPath: `/${old.join('/')}`,
                    path: `/${base}${route.replace(/\$id_?/, example).replace(/\/$/, '')}`,
                    routeId: `/_authed/${base}${route}`
                };
            }
        )
);
