/**
 * @module data/whats-new
 *
 * Curated What's New / Release Notes entries for the admin panel.
 *
 * ## Authoring conventions
 *
 * - **Order**: entries are sorted **newest-first** by `publishedAt`. Always insert
 *   new entries at the top of the array.
 * - **Archival policy**: remove entries whose `publishedAt` is older than
 *   approximately 6 months. Orphaned `seenIds` stored in user settings are
 *   harmless — the GET endpoint never returns entries that are no longer in this
 *   array, and leftover ids in `seenIds` are silently ignored.
 * - **Images**: do NOT publish an entry with an `image` field unless its origin
 *   is in {@link APPROVED_IMAGE_ORIGINS} (which, as of HOS-964, already includes
 *   `https://res.cloudinary.com` — Hospeda's one media CDN, already allowed by
 *   both apps' CSP `img-src`). A different origin still needs the checklist below.
 *   See SPEC-175 §9 (TBD-2, resolved) and T-016/T-018 for the original ops task.
 * - **`section`** (HOS-2985, required): what the entry is ABOUT, one of
 *   `accommodation | venue | experience | all-owners | partner | provider | editor | traveler`.
 *   It groups the weekly email under headings and drives the badge and filter
 *   chips on `/mi-cuenta/novedades/`. It is independent of `roles`, which keeps
 *   deciding who receives the entry; the one exception is `provider`, which is
 *   decided by data (the recipient owns a live host-trade listing) because a
 *   provider has no role.
 *   TODO(HOS-2986): this is a temporary exception to "roles decides visibility,
 *   section only groups"; HOS-2986 replaces it with a provider role or marker,
 *   or computed audiences. `scripts/check-whats-new-catalog.sh` fails an entry
 *   without a valid `section`.
 * - **ids**: ids are stable — never reuse a retired id. User settings may still
 *   reference it; a collision would silently mark a new entry as already seen.
 * - **`// origin:` comment**: an entry written by the smoke sign-off (HOS-1214
 *   §6.1) carries a `// origin: #NNNN, #NNNN` comment on the line(s) above it,
 *   naming the PRs it was written for. That comment is the ONLY link from an
 *   entry back to the PRs whose novelty decision it records, and it is what
 *   `hops whats-new drop` reads to flip those PRs to `whats-new-none` when the
 *   entry is withdrawn. Removing the comment does not break anything visible —
 *   it just makes the withdrawal unable to say which PRs to correct. Keep it
 *   attached to its entry.
 * - **Editing this file by hand is fine, and nothing overwrites you.** The
 *   date-resolution workflow only ever replaces the literal string
 *   `publishedAt: 'on-promotion'`; every other byte is copied through. Two
 *   consequences worth knowing: writing a REAL date by hand takes that entry
 *   out of the marker's protection and puts it under AC-9 (a past date is
 *   silently destroyed for every new account), and changing an `id` is harmless
 *   while the entry is unpublished — the guard still catches a collision.
 * - **Validation**: `WhatsNewCatalogSchema.parse(...)` runs at module import time.
 *   A malformed entry (e.g. missing required `es` title) will throw immediately
 *   and prevent the API process from serving traffic (AC-16, intended).
 *
 * ## Adding an image-bearing entry with a NEW (non-Cloudinary) CDN origin
 *
 * 1. Decide on the CDN origin (e.g. `https://assets.hospeda.com.ar`).
 * 2. Add the origin string to {@link APPROVED_IMAGE_ORIGINS} below.
 * 3. Update the CSP `img-src` directive in the security middleware or
 *    reverse-proxy config for whichever app(s) render the entry (see SPEC-175 §9).
 * 4. Add the entry with the `image` field populated.
 * 5. The CI test `apps/api/src/data/whats-new/__tests__/image-origin.test.ts`
 *    will fail if the image URL's origin is NOT in {@link APPROVED_IMAGE_ORIGINS}.
 *
 * **Never publish an entry with an `image` whose origin is not in this allowlist.**
 *
 * @see SPEC-175 §6.3, §9
 */
import type { WhatsNewEntry } from '@repo/schemas';
import { WhatsNewEntrySchema } from '@repo/schemas';
import { z } from 'zod';

/**
 * Approved CDN / image origins for What's New entry images (SPEC-175 §9 / T-018).
 *
 * **TBD-2 resolved (HOS-964)**: `https://res.cloudinary.com` is Hospeda's one
 * media CDN — every accommodation/venue/experience photo and every uploaded avatar
 * already goes through it (`@repo/media`'s `getMediaUrl`,
 * `apps/web/src/lib/media.ts`'s `ALLOWED_REMOTE_HOSTS`). It is ALREADY in both
 * apps' CSP `img-src` directive:
 * - `apps/admin/src/lib/csp-helpers.ts` — `https://res.cloudinary.com`
 * - `apps/web/src/lib/middleware-helpers.ts` — via `ALLOWED_REMOTE_HOSTS`
 *
 * So step 3 of the "adding an image-bearing entry" checklist above is already
 * satisfied for this origin — no CSP change needed to publish a Cloudinary
 * image in a What's New entry.
 *
 * ## How to add a DIFFERENT origin
 *
 * 1. Decide on the CDN host (e.g. `'https://assets.hospeda.com.ar'`).
 * 2. Add it to this set.
 * 3. Update the CSP `img-src` directive (security middleware / Coolify header)
 *    for whichever app(s) will render the entry.
 * 4. The CI test `image-origin.test.ts` will now pass for URLs from that origin.
 *
 * Keep this list minimal — add only origins you control and trust.
 */
export const APPROVED_IMAGE_ORIGINS: ReadonlySet<string> = new Set<string>([
    'https://res.cloudinary.com'
]);

/**
 * Ids of What's New entries that have been retired — removed from
 * {@link whatsNewEntries} under the ~6-month archival policy (HOS-1214 F-4).
 *
 * **This ledger is APPEND-ONLY.** Once an id is added here, it must never be
 * reused for a new entry. `seenIds`, stored per-user in the settings JSONB
 * column, is keyed by entry id: reusing a retired id would silently mark a
 * brand-new entry as "already seen" for anyone who had previously dismissed
 * the old one carrying that id. That failure is invisible — the affected
 * user simply never sees the new notification, and nothing in the API
 * response or logs suggests why.
 *
 * `scripts/check-whats-new-catalog.sh` fails the build (and CI, via its step
 * in `ci.yml`'s `guards` job) when a live entry's `id` also appears here.
 *
 * Starts empty. When an entry is archived: move its `id` string into this
 * set, then delete the entry object from {@link whatsNewEntries}. Never
 * remove an id that is already here.
 */
export const RETIRED_WHATS_NEW_IDS: ReadonlySet<string> = new Set<string>([]);

/**
 * Array schema for the curated catalog. Minimum 0 entries (empty is valid).
 * Parsed at module import time — a validation failure aborts API startup.
 */
const WhatsNewCatalogSchema = z.array(WhatsNewEntrySchema).min(0);

/**
 * Curated What's New entries. Validated at API boot via `WhatsNewCatalogSchema.parse`.
 *
 * ## Adding an entry
 *
 * ```ts
 * // Example entry (uncomment and customize):
 * // {
 * //   id: '2026-05-29-cron-history',
 * //   publishedAt: '2026-05-29T00:00:00Z',
 * //   highlight: true,
 * //   section: 'editor',
 * //   title: {
 * //     es: 'Historial de trabajos programados',
 * //     en: 'Cron job history',
 * //     pt: 'Histórico de tarefas'
 * //   },
 * //   body: {
 * //     es: 'Ahora podés ver el historial de ejecuciones de cada cron desde el panel de administración.',
 * //     en: 'You can now view the execution history of each scheduled job from the admin panel.',
 * //     pt: 'Agora você pode ver o histórico de execuções de cada tarefa agendada.'
 * //   },
 * //   roles: ['ADMIN', 'SUPER_ADMIN']
 * // }
 * ```
 */
// HOS-964 follow-up (owner finding, 2026-09-07): a brand-new visit to
// `/mi-cuenta/` lazily writes `baselineAt = now` on first read
// (`getWhatsNew.ts`'s `initWhatsNewBaseline` call), and `computeSeen`
// (`whats-new.helpers.ts`) treats any entry with `publishedAt <= baselineAt`
// as already seen. The four entries below were originally dated in the past
// (Sept 3-5), which meant anyone who had NEVER visited the dashboard before
// this batch shipped would baseline past all four and permanently lose them —
// only accounts with a pre-existing baseline would ever see them. `publishedAt`
// was moved to 2026-09-07 (the actual release day) for that reason, spread
// across distinct hours to preserve the original newest-first ordering (the
// GET handler sorts by `publishedAt` descending). The `id`s were DELIBERATELY
// left unchanged — they are the seen-state key and must stay stable, and they
// still honestly record when each change was made, which is real information
// distinct from when the batch was published. Do not "fix" this mismatch by
// renaming the ids to match `publishedAt`.
export const whatsNewEntries: WhatsNewEntry[] = WhatsNewCatalogSchema.parse([
    // origin: #5574
    {
        id: '2026-12-27-ai-search-shows-similar-results',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La búsqueda con IA te muestra resultados parecidos si no hay exactos',
            en: 'AI search shows similar results when there is no exact match',
            pt: 'A busca com IA mostra resultados parecidos quando não há um exato'
        },
        body: {
            es: 'Si buscás una salida como «kayak al atardecer en el río», la IA ya no la confunde con un alquiler. Y cuando no encuentra exactamente lo que pediste en experiencias, te muestra resultados parecidos y te avisa.',
            en: 'If you search for an outing such as «kayak al atardecer en el río» (sunset kayaking on the river), the AI no longer mistakes it for a rental. And when it cannot find exactly what you asked for in experiences, it shows similar results and tells you so.',
            pt: 'Se você busca um passeio como «kayak al atardecer en el río» (caiaque ao pôr do sol no rio), a IA não o confunde mais com um aluguel. E quando não encontra exatamente o que você pediu em experiências, mostra resultados parecidos e avisa.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5562
    {
        id: '2026-12-27-promotion-end-date-shows-last-valid-day',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las promociones muestran bien su fecha de fin',
            en: 'Promotions now show the right end date',
            pt: 'As promoções agora mostram a data final correta'
        },
        body: {
            es: 'En las promociones, «Hasta el…» ahora indica el último día en que valen, según la hora de Argentina. Antes podía mostrar un día de más.',
            en: 'On promotions, «Until…» now shows the last day they are valid, in Argentina time. It could previously show one day too many.',
            pt: 'Nas promoções, «Até…» agora indica o último dia em que valem, no horário da Argentina. Antes podia mostrar um dia a mais.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5565
    {
        id: '2026-12-27-ai-search-no-unrequested-features',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La búsqueda con IA ya no suma filtros que no pediste',
            en: 'AI search no longer adds filters you did not ask for',
            pt: 'A busca com IA não adiciona mais filtros que você não pediu'
        },
        body: {
            es: 'Al buscar experiencias o lugares para comer y salir con la IA, ya no se agregan características que no nombraste y que podían dejarte sin resultados.',
            en: 'When you use AI search for experiences or places to eat and go out, it no longer adds features you did not mention, which could leave you with no results.',
            pt: 'Ao buscar experiências ou lugares para comer e sair com a IA, ela não adiciona mais características que você não mencionou e que podiam deixar a busca sem resultados.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5564
    {
        id: '2026-12-27-cron-jobs-from-terminal',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Tareas programadas desde la terminal, sin copiar la sesión',
            en: 'Scheduled jobs from the terminal, without copying your session',
            pt: 'Tarefas agendadas pelo terminal, sem copiar a sessão'
        },
        body: {
            es: 'Ya podés listar y ejecutar las tareas programadas desde la terminal sin copiar la sesión del navegador. Cada ejecución queda en el historial con su origen.',
            en: 'You can now list and run scheduled jobs from the terminal without copying your browser session. Each run is kept in the history with its origin.',
            pt: 'Agora você pode listar e executar as tarefas agendadas pelo terminal sem copiar a sessão do navegador. Cada execução fica no histórico com sua origem.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5514
    {
        id: '2026-12-26-rate-each-aspect-venue-experience-reviews',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Reseñá locales y experiencias puntuando cada aspecto',
            en: 'Review venues and experiences by rating each aspect',
            pt: 'Avalie locais e experiências dando nota a cada aspecto'
        },
        body: {
            es: 'Ya podés publicar reseñas de experiencias desde la web. Tanto en experiencias como en locales puntuás con estrellas cada aspecto (los de un local dependen de si es para comer, para salir o ambos), el promedio se calcula solo y la ficha muestra el detalle de cada uno.',
            en: 'You can now post experience reviews from the website. For both experiences and venues you rate each aspect with stars (a venue’s aspects depend on whether it is for eating, going out or both), the average is calculated for you and the listing shows the breakdown.',
            pt: 'Agora você pode publicar avaliações de experiências pelo site. Tanto em experiências quanto em locais você dá estrelas a cada aspecto (os de um local dependem de ser para comer, para sair ou ambos), a média é calculada automaticamente e o anúncio mostra o detalhe de cada um.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5340
    {
        id: '2026-12-17-who-can-review-venues-and-experiences',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Tu cuenta puede reseñar locales y experiencias',
            en: 'Your account can review venues and experiences',
            pt: 'Sua conta pode avaliar locais e experiências'
        },
        body: {
            es: 'Con tu cuenta de usuario podés dejar reseñas en locales y experiencias, también si tenés uno propio y querés opinar sobre los de otros. Publicar una reseña requiere ahora un permiso específico, y una cuenta que no lo tiene no puede hacerlo.',
            en: 'With your user account you can leave reviews on venues and experiences, also if you own one and want to review other people’s. Posting a review now requires a specific permission, and an account without it cannot do so.',
            pt: 'Com sua conta de usuário você pode deixar avaliações em locais e experiências, mesmo que tenha um seu e queira opinar sobre os de outros. Publicar uma avaliação agora exige uma permissão específica, e uma conta sem ela não pode fazer isso.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5305
    {
        id: '2026-12-16-menu-section-description',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'venue',
        roles: ['VENUE_OWNER'],
        title: {
            es: 'Sumá una descripción a cada sección de tu carta',
            en: 'Add a description to each section of your menu',
            pt: 'Adicione uma descrição a cada seção do seu cardápio'
        },
        body: {
            es: 'En el editor de carta, cada sección tiene ahora una «Descripción de la sección (opcional)», de hasta 500 caracteres, que podés traducir al inglés y al portugués con IA. Tu ficha pública la muestra en el idioma que elija quien mira la carta.',
            en: 'In the menu editor, each section now has an optional section description of up to 500 characters, which you can translate into English and Portuguese with AI. Your public listing shows it in the language the reader picks for the menu.',
            pt: 'No editor de cardápio, cada seção agora tem uma descrição opcional de até 500 caracteres, que você pode traduzir para inglês e português com IA. Seu anúncio público a mostra no idioma que a pessoa escolher para ver o cardápio.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5261
    {
        id: '2026-12-15-venue-experience-gallery-asks-to-sign-in',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'La galería de tu local o experiencia avisa si no iniciaste sesión',
            en: 'Your venue or experience gallery tells you when you are not signed in',
            pt: 'A galeria do seu local ou experiência avisa se você não entrou na conta'
        },
        body: {
            es: 'Si se intenta abrir la galería de gestión de un local o experiencia sin sesión, la respuesta ahora pide iniciar sesión en lugar de decir que faltan permisos. Con sesión, cada dueño sigue sin poder ver las galerías ajenas.',
            en: 'Opening the management gallery of a venue or experience without being signed in now asks you to sign in instead of saying you lack permission. When signed in, owners still cannot see other people’s galleries.',
            pt: 'Ao tentar abrir a galeria de gestão de um local ou experiência sem entrar na conta, a resposta agora pede para você entrar, em vez de dizer que faltam permissões. Com a sessão iniciada, cada proprietário continua sem poder ver as galerias de outros.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5502
    {
        id: '2026-12-26-admin-experience-price-on-request-and-owner-promotions',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Experiencias a consultar y promociones de propietarios, desde el panel',
            en: 'Price-on-request experiences and owner promotions, from the panel',
            pt: 'Experiências com preço sob consulta e promoções de proprietários, pelo painel'
        },
        body: {
            es: 'Ya podés crear una experiencia con «Consultar precio» sin cargar un precio. En «Promos para hosts», «Crear promoción» te deja elegir el propietario; «Editar» abre con los datos de la promoción, guarda solo lo que cambiaste y permite dejarla sin fecha de fin. El filtro por estado muestra solo las promociones de ese estado.',
            en: 'You can now create an experience with «Price on request» without entering a price. In «Host promotions», «Create promotion» lets you pick the owner; «Edit» opens with the promotion’s data, saves only what you changed, and lets you leave it with no end date. The status filter shows only promotions in that status.',
            pt: 'Agora você pode criar uma experiência com «Preço sob consulta» sem informar um preço. Em «Promoções para anfitriões», «Criar promoção» permite escolher o proprietário; «Editar» abre com os dados da promoção, salva só o que você mudou e permite deixá-la sem data de término. O filtro por status mostra só as promoções nesse status.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5389
    {
        id: '2026-12-21-promotion-switch-back-to-all-properties',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Una promoción vuelve a aplicar a todas tus propiedades',
            en: 'A promotion can go back to covering all your properties',
            pt: 'Uma promoção pode voltar a valer para todas as suas propriedades'
        },
        body: {
            es: 'Si una promoción estaba asignada a una sola propiedad, ahora podés editarla, elegir «Todas mis propiedades» y guardar: el cambio queda guardado.',
            en: 'If a promotion was assigned to a single property, you can now edit it, choose «All my properties» and save: the change sticks.',
            pt: 'Se uma promoção estava atribuída a uma única propriedade, agora você pode editá-la, escolher «Todas as minhas propriedades» e salvar: a alteração fica salva.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5308
    {
        id: '2026-12-16-editable-venue-experience-ai-search-prompts',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Editá desde el panel cómo busca la IA locales y experiencias',
            en: 'Edit how the AI searches venues and experiences from the panel',
            pt: 'Edite pelo painel como a IA busca locais e experiências'
        },
        body: {
            es: 'En «Prompts IA» aparecen «Búsqueda de locales» y «Búsqueda de experiencias», igual que la de alojamientos. Cada cambio se guarda como una versión nueva y se aplica enseguida en «Buscá con IA»; si algo no sale bien, activás la versión anterior y queda como estaba.',
            en: 'Under «AI prompts» you now have «Venue search» and «Experience search», just like accommodation search. Each change is saved as a new version and takes effect right away in «Search with AI»; if something goes wrong, activate the previous version and everything is back as it was.',
            pt: 'Em «Prompts de IA» agora aparecem «Busca de locais» e «Busca de experiências», como a de hospedagens. Cada alteração é salva como uma nova versão e passa a valer na hora em «Busque com IA»; se algo der errado, você ativa a versão anterior e tudo volta a ser como era.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5256, #5260, #5267, #5269, #5272, #5276, #5313
    {
        id: '2026-12-15-discover-venues-and-experiences',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Nuevas formas de encontrar dónde salir y qué hacer',
            en: 'New ways to find where to go and what to do',
            pt: 'Novas formas de descobrir onde sair e o que fazer'
        },
        body: {
            es: 'Cada destino tiene ahora su página de «Comer y salir» y de «Experiencias», con los «Mejor puntuados», y el inicio muestra locales y experiencias. Podés verlos en un mapa, compararlos lado a lado, entrar a las experiencias por tipo y filtrarlas por precio. En cada ficha aparecen opciones similares y «Qué hay cerca», en las experiencias podés crear alertas de precio y, en las dos secciones, enviar una consulta desde la ficha.',
            en: "Every destination now has its own «Eat and go out» and «Experiences» page, with the «Top rated» ones, and the home page shows venues and experiences. You can see them on a map, compare them side by side, browse experiences by type and filter them by price. Each listing shows similar options and «What's nearby», you can set price alerts on experiences and, in both sections, send an inquiry from the listing.",
            pt: 'Cada destino agora tem sua página de «Comer e sair» e de «Experiências», com os «Mais bem avaliados», e a página inicial mostra locais e experiências. Você pode vê-los em um mapa, compará-los lado a lado, navegar pelas experiências por tipo e filtrá-las por preço. Cada anúncio mostra opções parecidas e «O que há por perto», nas experiências você pode criar alertas de preço e, nas duas seções, enviar uma consulta pelo anúncio.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #5258, #5265, #5275, #5283, #5319, #5333, #5386
    {
        id: '2026-12-15-venue-experience-listing-pages',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Tu local o experiencia: video, Google, promociones y más',
            en: 'Your venue or experience: video, Google, promotions and more',
            pt: 'Seu local ou experiência: vídeo, Google, promoções e mais'
        },
        body: {
            es: 'Ahora podés sumar un video de YouTube, Vimeo o Dailymotion desde «Fotos», en todos los planes, o subir tu propio MP4 (Pro y Premium, o con un complemento en Básico). En «Buscadores (Google)» editás el título y la descripción con que aparecés, en «Reputación externa» mostrás tu puntaje de Google y, según tu plan, publicás promociones. Las fichas verificadas muestran el sello, y una experiencia puede aparecer en hasta 5 destinos con «Destinos adicionales».',
            en: 'You can now add a YouTube, Vimeo or Dailymotion video from «Photos», on every plan, or upload your own MP4 (Pro and Premium, or with an add-on on Basic). In «Search engines (Google)» you edit the title and description you appear with, in «External reputation» you show your Google score and, depending on your plan, you publish promotions. Verified listings show the badge, and an experience can appear in up to 5 destinations with «Additional destinations».',
            pt: 'Agora você pode adicionar um vídeo do YouTube, Vimeo ou Dailymotion em «Fotos», em todos os planos, ou enviar seu próprio MP4 (Pro e Premium, ou com um complemento no Básico). Em «Mecanismos de busca (Google)» você edita o título e a descrição com que aparece, em «Reputação externa» mostra sua nota do Google e, conforme o plano, publica promoções. Os anúncios verificados mostram o selo, e uma experiência pode aparecer em até 5 destinos com «Destinos adicionais».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #5270, #5277, #5284, #5303, #5357
    {
        id: '2026-12-15-venue-experience-inquiries-reviews-views',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Respondé consultas y reseñas, y mirá tus visitas',
            en: 'Answer inquiries and reviews, and check your views',
            pt: 'Responda consultas e avaliações e acompanhe suas visitas'
        },
        body: {
            es: 'Los viajeros ya pueden consultarte desde la ficha de tu local o experiencia, y respondés desde tu bandeja. Te avisamos por mail cuando se publica una reseña y la podés responder como en alojamientos, con el filtro «Sin responder». En Mi cuenta ves tus visitas día por día y las métricas de consultas de cada tipo de ficha.',
            en: 'Travelers can now send you inquiries from your venue or experience listing, and you reply from your inbox. We email you when a review is published and you can reply to it as with accommodations, with the «Unanswered» filter. In My account you see your views day by day and the inquiry figures for each kind of listing.',
            pt: 'Os viajantes já podem consultar você pelo anúncio do seu local ou experiência, e você responde na sua caixa de entrada. Avisamos por e-mail quando uma avaliação é publicada e você pode respondê-la como nas hospedagens, com o filtro «Sem resposta». Em Minha conta você vê as visitas dia a dia e as métricas de consultas de cada tipo de anúncio.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #5280, #5305, #5358, #5364, #5372, #5376, #5377, #5378
    {
        id: '2026-12-15-venue-menu-events-and-reservations',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'venue',
        roles: ['VENUE_OWNER'],
        title: {
            es: 'Eventos, reservas y carta traducida para tu local',
            en: 'Events, reservations and a translated menu for your venue',
            pt: 'Eventos, reservas e cardápio traduzido para seu local'
        },
        body: {
            es: 'Publicá eventos: Básico 1 activo, Pro hasta 10 y con repetición semanal, Premium sin tope y con estadísticas por evento. Los locales de salida nocturna en Pro y Premium pueden abrir una «Lista de invitados» (100 por evento en Pro, sin tope en Premium). Con Premium recibís pedidos de mesa o VIP y de grupos, que aceptás o rechazás, y podés ofrecer un festejo de cumpleaños. Además, la IA te propone la traducción de tu carta y vos la revisás antes de guardar; cada clic usa una sola unidad de tu cupo.',
            en: 'Publish events: 1 active on Basic, up to 10 with weekly repeats on Pro, unlimited with per-event statistics on Premium. Nightlife venues on Pro and Premium can open a «Guest list» (100 per event on Pro, unlimited on Premium). With Premium you receive table or VIP and group requests, which you accept or decline, and you can offer a birthday celebration. Also, AI suggests the translation of your menu and you review it before saving; each click uses a single unit of your quota.',
            pt: 'Publique eventos: 1 ativo no Básico, até 10 com repetição semanal no Pro, sem limite e com estatísticas por evento no Premium. Locais de vida noturna nos planos Pro e Premium podem abrir uma «Lista de convidados» (100 por evento no Pro, sem limite no Premium). No Premium você recebe pedidos de mesa ou VIP e de grupos, que aceita ou recusa, e pode oferecer uma comemoração de aniversário. Além disso, a IA sugere a tradução do seu cardápio e você revisa antes de salvar; cada clique usa uma única unidade da sua cota.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #5306, #5368, #5374
    {
        id: '2026-12-16-featured-and-vip-only-now-premium',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Cambios en los planes: el destaque y «Solo VIP» pasan a Premium',
            en: 'Plan changes: featured listing and «VIP only» move to Premium',
            pt: 'Mudanças nos planos: destaque e «Só VIP» passam para o Premium'
        },
        body: {
            es: 'El destaque de ficha queda incluido solo en Premium: los planes Pro ya no lo traen. Las promociones «Solo VIP» también quedan en Premium; en Básico y Pro las sumás con un complemento. En locales y experiencias, la descripción con formato es de Pro y Premium, y el cupo del chat con IA pasa a 50 en Básico, 250 en Pro y 1.250 en Premium. Si tu local está destacado, sus eventos muestran la marca «Destacado».',
            en: 'The featured listing is now included only in Premium: Pro plans no longer have it. «VIP only» promotions also stay in Premium; on Basic and Pro you add them with an add-on. For venues and experiences, the formatted description is for Pro and Premium, and the AI chat quota becomes 50 on Basic, 250 on Pro and 1,250 on Premium. If your venue is featured, its events show the «Featured» mark.',
            pt: 'O destaque do anúncio fica incluído apenas no Premium: os planos Pro não o trazem mais. As promoções «Só VIP» também ficam no Premium; no Básico e no Pro você as adiciona com um complemento. Em locais e experiências, a descrição formatada é do Pro e do Premium, e a cota do chat com IA passa a 50 no Básico, 250 no Pro e 1.250 no Premium. Se seu local está em destaque, os eventos dele mostram a marca «Destaque».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #5467, #5476, #5496
    {
        id: '2026-12-24-preview-link-and-account-help',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Mostrá tu ficha antes de publicarla y controlá los accesos de soporte',
            en: 'Show your listing before publishing it, and control support access',
            pt: 'Mostre seu anúncio antes de publicar e controle os acessos do suporte'
        },
        body: {
            es: 'Con «Copiar link de vista previa» compartís tu ficha sin publicar: quien tenga el link la ve tal como va a quedar, durante 14 días, y podés revocarlo. Además, nuestro equipo autorizado puede ayudarte entrando a tu cuenta, sin poder pagar, cambiar tu contraseña ni borrar fichas; en «Accesos de soporte» ves esos accesos y los podés quitar. Si te creamos la cuenta, recibís un link para elegir tu contraseña y activarla.',
            en: 'With «Copy preview link» you share your unpublished listing: anyone with the link sees it as it will look, for 14 days, and you can revoke it. Also, our authorized team can help you by entering your account, without being able to pay, change your password or delete listings; in «Support access» you see those accesses and can remove them. If we create the account for you, you get a link to choose your password and activate it.',
            pt: 'Com «Copiar link de prévia» você compartilha seu anúncio não publicado: quem tiver o link o vê como vai ficar, por 14 dias, e você pode revogá-lo. Além disso, nossa equipe autorizada pode ajudar entrando na sua conta, sem poder pagar, trocar sua senha ou excluir anúncios; em «Acessos do suporte» você vê esses acessos e pode removê-los. Se criarmos a conta para você, você recebe um link para escolher sua senha e ativá-la.'
        },
        translations: { en: 'machine', pt: 'machine' }
    },
    // origin: #5495
    {
        id: '2026-12-25-whatsapp-assistant',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        title: {
            es: 'Usá el asistente de Hospeda desde WhatsApp',
            en: 'Use the Hospeda assistant from WhatsApp',
            pt: 'Use o assistente da Hospeda pelo WhatsApp'
        },
        body: {
            es: 'Ahora podés usar el asistente de Hospeda desde WhatsApp. Vinculá tu número en Mi cuenta → Asistentes de IA: te damos un código, se lo mandás al número del asistente y listo. Ahí también ves el número, para volver a encontrar el chat cuando quieras.\n\nDesde el chat consultás tus publicaciones, reseñas y consultas, y podés pedirle cambios en tus publicaciones. Antes de hacer cualquier cambio te muestra una vista previa, y no pasa nada hasta que lo confirmás.\n\nEl asistente depende de tu plan o del complemento y tiene un límite mensual de interacciones. Si tu plan no lo incluye, la sección te lo avisa.',
            en: "You can now use the Hospeda assistant from WhatsApp. Link your number in My account → AI assistants: we give you a code, you send it to the assistant's number and you are done. The number is shown there too, so you can find the chat again whenever you want.\n\nFrom the chat you can check your listings, reviews and inquiries, and ask it to change your listings. Before making any change it shows you a preview, and nothing happens until you confirm it.\n\nThe assistant depends on your plan or the add-on and has a monthly interaction limit. If your plan does not include it, the section tells you.",
            pt: 'Agora você pode usar o assistente da Hospeda pelo WhatsApp. Vincule seu número em Minha conta → Assistentes de IA: damos um código, você o envia para o número do assistente e pronto. O número também aparece ali, para você encontrar a conversa de novo quando quiser.\n\nPelo chat você consulta seus anúncios, avaliações e consultas, e pode pedir alterações nos seus anúncios. Antes de fazer qualquer alteração ele mostra uma prévia, e nada acontece até você confirmar.\n\nO assistente depende do seu plano ou do complemento e tem um limite mensal de interações. Se o seu plano não o inclui, a seção avisa você.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5479
    {
        id: '2026-12-24-language-and-theme-follow-you',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Hospeda recuerda tu idioma y tu tema',
            en: 'Hospeda remembers your language and theme',
            pt: 'A Hospeda lembra seu idioma e seu tema'
        },
        body: {
            es: 'Cuando iniciás sesión, el sitio vuelve al idioma y al tema que guardaste, aunque hayas entrado desde una página en otro idioma. Podés cambiarlos desde el menú de tu cuenta, y al cerrar sesión se mantienen.',
            en: 'When you sign in, the site goes back to the language and theme you saved, even if you came in from a page in another language. You can change them from your account menu, and they stay the same when you sign out.',
            pt: 'Quando você faz login, o site volta ao idioma e ao tema que você salvou, mesmo que tenha entrado por uma página em outro idioma. Você pode alterá-los no menu da sua conta, e eles se mantêm quando você sai.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5474, #5484
    {
        id: '2026-12-24-public-stats-page-for-sales',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Publicá una página de estadísticas para mostrar a clientes potenciales',
            en: 'Publish a stats page to show prospective clients',
            pt: 'Publique uma página de estatísticas para mostrar a clientes em potencial'
        },
        body: {
            es: 'Ahora podés publicar /es/estadisticas/ con visitantes, páginas vistas, origen, dispositivos, cómo llega la gente, contactos y publicaciones, con 7 períodos predefinidos, filtro por Alojamientos, Comer y salir o Experiencias y descarga en PDF. La página no se indexa ni tiene enlaces desde el sitio: en Plataforma → Estadísticas públicas elegís qué cifras se publican (con mínimo y redondeo opcional) y ves una vista previa en vivo antes de guardar.',
            en: 'You can now publish /es/estadisticas/ with visitors, page views, origin, devices, how people arrive, contacts and listings, with 7 preset periods, a filter by Accommodations, Food & nightlife or Experiences, and a PDF download. The page is not indexed and has no links from the site: in Platform → Public stats you choose which figures are published (with a minimum and optional rounding) and see a live preview before saving.',
            pt: 'Agora você pode publicar /es/estadisticas/ com visitantes, páginas vistas, origem, dispositivos, como as pessoas chegam, contatos e anúncios, com 7 períodos predefinidos, filtro por Hospedagens, Comer e sair ou Experiências e download em PDF. A página não é indexada nem tem links a partir do site: em Plataforma → Estatísticas públicas você escolhe quais números são publicados (com mínimo e arredondamento opcional) e vê uma prévia ao vivo antes de salvar.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5475
    {
        id: '2026-12-24-personal-stats-links-for-prospects',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Compartí las estadísticas de Hospeda con un enlace personal',
            en: 'Share Hospeda stats with a personal link',
            pt: 'Compartilhe as estatísticas da Hospeda com um link pessoal'
        },
        body: {
            es: 'En Plataforma → «Enlaces de estadísticas» creás un enlace para un cliente potencial (nombre, vigencia e idioma). Al abrirlo ve «Hospeda en números» en modo detallado, con cifras exactas y su propio rango de fechas. Ves la primera y última apertura y cuántas veces se abrió, y podés revocarlo cuando quieras: desde ahí solo muestra la vista pública.',
            en: 'In Platform → «Stats links» you create a link for a prospective client (name, validity and language). When they open it they see «Hospeda in numbers» in detailed mode, with exact figures and their own date range. You see the first and last opening and how many times it was opened, and you can revoke it at any time: from then on it only shows the public view.',
            pt: 'Em Plataforma → «Links de estatísticas» você cria um link para um cliente em potencial (nome, validade e idioma). Ao abri-lo, ele vê «Hospeda em números» no modo detalhado, com números exatos e seu próprio intervalo de datas. Você vê a primeira e a última abertura e quantas vezes foi aberto, e pode revogá-lo quando quiser: a partir daí ele mostra apenas a visão pública.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5473
    {
        id: '2026-12-24-choose-umami-tracking-mode',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Elegí cómo se mide el sitio con Umami',
            en: 'Choose how the site is measured with Umami',
            pt: 'Escolha como o site é medido com o Umami'
        },
        body: {
            es: 'En Plataforma → Configuración crítica → «Modo de medición» alternás entre «Solo con consentimiento» y «Todos los visitantes», con confirmación y registro de quién lo cambió y cuándo. El banner de cookies y las páginas de cookies y privacidad muestran solos el texto del modo vigente; la grabación de sesiones siempre exige consentimiento.',
            en: 'In Platform → Critical settings → «Measurement mode» you switch between «Consent only» and «All visitors», with a confirmation and a record of who changed it and when. The cookie banner and the cookies and privacy pages automatically show the text for the mode in force; session recording always requires consent.',
            pt: 'Em Plataforma → Configuração crítica → «Modo de medição» você alterna entre «Só com consentimento» e «Todos os visitantes», com confirmação e registro de quem alterou e quando. O banner de cookies e as páginas de cookies e privacidade mostram sozinhos o texto do modo vigente; a gravação de sessões sempre exige consentimento.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5441, #5481, #5354
    {
        id: '2026-12-22-no-paying-twice-for-what-your-plan-includes',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'No te cobramos un complemento que tu plan ya incluye',
            en: "We won't charge you for an add-on your plan already includes",
            pt: 'Não cobramos um complemento que seu plano já inclui'
        },
        body: {
            es: 'Al sumar un complemento, el plan que ya te da eso, por ejemplo las promos solo para VIP, aparece deshabilitado con el motivo «Tu plan ya incluye este complemento». Si ningún plan lo necesita, el complemento directamente no se ofrece, y si la compra llega igual se frena antes de pagar, sin ningún cobro.',
            en: 'When you add an add-on, a plan that already gives you that, for example VIP-only promotions, shows as unavailable with the reason "Your plan already includes this add-on". If none of your plans needs it, the add-on is not offered at all, and if a purchase gets through anyway it stops before payment, with no charge.',
            pt: 'Ao adicionar um complemento, o plano que já te dá isso, por exemplo as promoções só para VIP, aparece desabilitado com o motivo «Seu plano já inclui este complemento». Se nenhum plano precisar dele, o complemento nem é oferecido, e se a compra chegar mesmo assim ela para antes do pagamento, sem nenhuma cobrança.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5437
    {
        id: '2026-12-22-plans-table-shows-add-on-amount',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'La tabla de planes dice cuánto suma cada complemento',
            en: 'The plans table shows how much each add-on adds',
            pt: 'A tabela de planos mostra quanto cada complemento soma'
        },
        body: {
            es: 'Al comparar planes, los límites que podés ampliar con un complemento ahora dicen cuánto suman, por ejemplo «+5 con complemento», en lugar de solo «Con complemento».',
            en: 'When you compare plans, limits you can extend with an add-on now say how much they add, for example «+5 with add-on», instead of just «With add-on».',
            pt: 'Ao comparar planos, os limites que você pode ampliar com um complemento agora dizem quanto somam, por exemplo «+5 com complemento», em vez de só «Com complemento».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5443
    {
        id: '2026-12-23-notify-me-only-when-it-can-arrive',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: '«Avisame» aparece solo cuando el aviso te puede llegar',
            en: '«Notify me» only appears when the reminder can reach you',
            pt: '«Me avise» só aparece quando o aviso pode chegar'
        },
        body: {
            es: 'Si ya es muy tarde para recordarte un evento, la ficha del local te lo dice en lugar de ofrecerte «Avisame», y un aviso que ya no se va a poder enviar deja de mostrarse como «Te avisamos». Tampoco aparece en los locales que no envían avisos.',
            en: "If it is too late to remind you about an event, the venue's page tells you so instead of offering «Notify me», and a reminder that can no longer be sent stops showing as «We will notify you». It does not appear for venues that do not send reminders either.",
            pt: 'Se já for tarde demais para lembrar você de um evento, a página do local avisa em vez de oferecer «Me avise», e um aviso que não poderá mais ser enviado deixa de aparecer como «Vamos te avisar». Ele também não aparece nos locais que não enviam avisos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5439, #5464
    {
        id: '2026-12-24-addons-you-no-longer-need',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'Te mostramos los complementos que ya no te sirven',
            en: 'We show you the add-ons you no longer need',
            pt: 'Mostramos os complementos de que você não precisa mais'
        },
        body: {
            es: 'En Mi cuenta → Complementos aparece «Complementos que ya no te sirven»: los packs que tu plan ya incluye o que tu rubro no usa, cada uno con su motivo y un botón para darlo de baja. No cancelamos nada solos: vos decidís.',
            en: 'In My account → Add-ons you now see «Add-ons that no longer help you»: the packs your plan already includes or your business type does not use, each with its reason and a button to withdraw it. We never cancel anything on our own: it is your call.',
            pt: 'Em Minha conta → Complementos aparece «Complementos que não ajudam mais»: os pacotes que seu plano já inclui ou que seu ramo não usa, cada um com o motivo e um botão para cancelá-lo. Não cancelamos nada sozinhos: a decisão é sua.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5460
    {
        id: '2026-12-24-destination-hard-delete-ok',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'Borrar un destino definitivamente ya responde bien',
            en: 'Permanently deleting a destination now responds correctly',
            pt: 'Excluir um destino definitivamente agora responde corretamente'
        },
        body: {
            es: 'Al borrar un destino de forma permanente desde el admin, ahora te avisa que salió bien. Antes mostraba un error aunque el destino sí se borraba. También se arreglaron restaurar y el borrado normal.',
            en: 'When you permanently delete a destination from the admin, it now confirms success. Before, it showed an error even though the destination was deleted. Restoring and regular deletion were fixed too.',
            pt: 'Ao excluir um destino definitivamente pelo admin, agora ele confirma que deu certo. Antes mostrava um erro mesmo com o destino excluído. Restaurar e a exclusão normal também foram corrigidos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5462, #5471
    {
        id: '2026-12-24-admin-translation-cost-tracked',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        title: {
            es: 'El costo de traducir contenido ahora se ve',
            en: 'The cost of translating content is now visible',
            pt: 'O custo de traduzir conteúdo agora fica visível'
        },
        body: {
            es: '«Traducir ahora», el lote de traducción con IA y la traducción automática al guardar destinos, eventos y posts registran su uso de IA y el costo estimado, así que se ven en las estadísticas de uso de IA. Las traducciones del staff no consumen la cuota de los dueños.',
            en: '"Translate now", the AI translation batch and the automatic translation when saving destinations, events and posts now record their AI usage and estimated cost, so they show up in the AI usage stats. Staff translations do not use owners\' quota.',
            pt: '«Traduzir agora», o lote de tradução com IA e a tradução automática ao salvar destinos, eventos e posts agora registram seu uso de IA e o custo estimado, aparecendo nas estatísticas de uso de IA. As traduções da equipe não consomem a cota dos donos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5461
    {
        id: '2026-12-24-seo-description-in-page-language',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las descripciones para buscadores ahora van en tu idioma',
            en: 'Search engine descriptions now match your language',
            pt: 'As descrições para buscadores agora vêm no seu idioma'
        },
        body: {
            es: 'En las páginas en inglés y portugués de alojamientos, destinos, eventos y notas que todavía no están traducidos, la descripción que ven los buscadores y que aparece al compartir un link ahora está en el idioma de la página y no en español.',
            en: 'On English and Portuguese pages of accommodations, destinations, events and articles that are not translated yet, the description shown in search engines and when sharing links is now in the page language instead of Spanish.',
            pt: 'Nas páginas em inglês e português de hospedagens, destinos, eventos e artigos ainda não traduzidos, a descrição exibida nos buscadores e ao compartilhar links agora está no idioma da página, e não em espanhol.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5463, #5472
    {
        id: '2026-12-24-curated-content-wording-fixes',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Ajustamos la redacción sobre localidades y Concepción del Uruguay',
            en: 'We fixed the wording about localities and Concepción del Uruguay',
            pt: 'Ajustamos a redação sobre localidades e Concepción del Uruguay'
        },
        body: {
            es: 'Las notas de viaje, los puntos de interés y otros textos del sitio ya no llaman «pueblos» a las localidades de la región. Y la página de Concepción del Uruguay ahora cuenta que fue capital de Entre Ríos entre 1860 y 1883, en lugar de decir que fue la «primera capital».',
            en: 'Travel articles, points of interest and other site texts no longer call the region\'s localities "villages". The Concepción del Uruguay page now says it was capital of Entre Ríos between 1860 and 1883, instead of calling it the "first capital".',
            pt: 'Os artigos de viagem, os pontos de interesse e outros textos do site não chamam mais as localidades da região de «povoados». A página de Concepción del Uruguay agora diz que foi capital de Entre Ríos entre 1860 e 1883, em vez de «primeira capital».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5393
    {
        id: '2026-12-21-guest-list-mail-says-reservation',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        roles: ['USER'],
        title: {
            es: 'Anotate en listas de invitados y pedí reservas en locales',
            en: 'Join guest lists and request venue reservations',
            pt: 'Entre em listas de convidados e peça reservas em locais'
        },
        body: {
            es: 'En «Comer y salir», según lo que ofrezca cada local, podés anotarte en la lista de invitados de un evento, pedir mesa o reservado VIP (el local acepta o rechaza), reservar para un grupo y sumar a tus amigos con un link, o avisar que es tu cumpleaños. Todo queda en «Mis reservas», y los mails llegan en tu idioma.',
            en: "In «Eat and go out», depending on what each venue offers, you can join an event's guest list, request a table or VIP booth (the venue accepts or declines), book for a group and add your friends with a link, or say it is your birthday. It all shows up in «My reservations», and the emails arrive in your language.",
            pt: 'Em «Comer e sair», conforme o que cada local oferece, você pode entrar na lista de convidados de um evento, pedir mesa ou área VIP (o local aceita ou recusa), reservar para um grupo e chamar seus amigos com um link, ou avisar que é seu aniversário. Tudo fica em «Minhas reservas», e os e-mails chegam no seu idioma.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5388, #5373
    {
        id: '2026-12-20-video-link-error-says-why',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'Te decimos por qué no se pudo guardar un video',
            en: 'We tell you why a video could not be saved',
            pt: 'Dizemos por que um vídeo não pôde ser salvo'
        },
        body: {
            es: 'Si pegás un link de video de un sitio que no aceptamos, el editor de fotos te lo avisa junto al campo: solo se aceptan links de YouTube, Vimeo o Dailymotion.',
            en: 'If you paste a video link from a site we do not accept, the photo editor tells you right next to the field: only YouTube, Vimeo or Dailymotion links are accepted.',
            pt: 'Se você colar um link de vídeo de um site que não aceitamos, o editor de fotos avisa ao lado do campo: apenas links do YouTube, Vimeo ou Dailymotion são aceitos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5435
    {
        id: '2026-12-22-price-alerts-email-in-your-language',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        roles: ['USER'],
        title: {
            es: 'El resumen de alertas de precio llega en tu idioma',
            en: 'Your price alert summary now arrives in your language',
            pt: 'O resumo de alertas de preço agora chega no seu idioma'
        },
        body: {
            es: 'El mail con las bajas de precio de tus alojamientos guardados ahora llega en español, inglés o portugués, según el idioma de tu cuenta. El link «Administrar mis alertas» te lleva a la página en ese mismo idioma.',
            en: 'The email with price drops on your saved accommodations now arrives in Spanish, English or Portuguese, matching your account language. The «Manage my alerts» link opens the page in that same language.',
            pt: 'O e-mail com as quedas de preço das suas hospedagens salvas agora chega em espanhol, inglês ou português, conforme o idioma da sua conta. O link «Gerenciar meus alertas» abre a página nesse mesmo idioma.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5440, #5282, #5302, #5363
    {
        id: '2026-12-22-newsletter-blocks-without-repeats',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'editor',
        title: {
            es: 'Más tipos de contenido en el newsletter, sin repetidos',
            en: 'More content types in the newsletter, with no repeats',
            pt: 'Mais tipos de conteúdo na newsletter, sem repetições'
        },
        body: {
            es: 'Las campañas recurrentes ya pueden incluir bloques de locales, experiencias, notas, eventos y socios, además de alojamientos, y los alojamientos se pueden elegir por destacados. Si un contenido ya aparece en un bloque, los siguientes lo saltean y se completan con los próximos de su lista. Un bloque que queda vacío no se muestra.',
            en: 'Recurring campaigns can now include blocks of venues, experiences, articles, events and partners, besides accommodations, and accommodations can be picked by featured. If an item already appears in one block, the following ones skip it and fill up with the next ones on their list. A block left empty is not shown.',
            pt: 'As campanhas recorrentes já podem incluir blocos de locais, experiências, artigos, eventos e parceiros, além de hospedagens, e as hospedagens podem ser escolhidas por destaque. Se um conteúdo já aparece em um bloco, os seguintes o pulam e se completam com os próximos da lista. Um bloco que fica vazio não é exibido.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5446, #5375
    {
        id: '2026-12-23-plans-tables-clearer-and-translated',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'Tablas de planes más claras y en tu idioma',
            en: 'Clearer plan tables, in your language',
            pt: 'Tabelas de planos mais claras e no seu idioma'
        },
        body: {
            es: 'Las tablas de planes de «Comer y salir» y de «Experiencias» suman filas para promociones y promociones Solo VIP, y la de «Comer y salir» también para eventos. Los planes con un límite ilimitado ya no ofrecen ampliarlo con un complemento, y el sello verificado se nombra igual en las tarjetas y en la tabla. Además, la opción «Repetir tour» de tus preferencias ya sale en inglés y portugués.',
            en: 'The plan tables for «Food & nightlife» and «Experiences» add rows for promotions and VIP-only promotions, and the «Food & nightlife» one for events too. Plans with an unlimited limit no longer offer to extend it with an add-on, and the verified badge has the same name on the cards and in the table. The «Repeat tour» option in your preferences now also appears in English and Portuguese.',
            pt: 'As tabelas de planos de «Comer e sair» e de «Experiências» ganham linhas para promoções e promoções só para VIP, e a de «Comer e sair» também para eventos. Os planos com limite ilimitado não oferecem mais ampliá-lo com um complemento, e o selo verificado tem o mesmo nome nos cartões e na tabela. Além disso, a opção «Repetir tour» das suas preferências agora aparece em inglês e português.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5413
    {
        id: '2026-12-21-badge-image-download',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Descargá la imagen de tu badge para ponerla en tu web',
            en: 'Download your badge image to put it on your website',
            pt: 'Baixe a imagem do seu selo para colocá-la no seu site'
        },
        body: {
            es: 'En «Badge para tu web» ahora tenés un botón «Descargar imagen» que baja el PNG del color y el tamaño que elegiste. Las instrucciones para Wix y otros armadores de sitios te piden usar ese botón, subir la imagen y ponerle el enlace, así el link cuenta en tu propia página.',
            en: 'On the «Website badge» page there is now a «Download image» button that downloads the PNG of the color and size you chose. The instructions for Wix and other site builders now tell you to use that button, upload the image and put the link on it, so the link counts on your own page.',
            pt: 'Em «Selo para o seu site» agora há um botão «Baixar imagem» que baixa o PNG da cor e do tamanho que você escolheu. As instruções para Wix e outros construtores de sites agora pedem para usar esse botão, enviar a imagem e colocar o link nela, assim o link conta na sua própria página.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5408
    {
        id: '2026-12-21-badge-for-owner-websites',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Sumá el badge «Encontranos en Hospeda» a tu web',
            en: 'Add the «Encontranos en Hospeda» badge to your website',
            pt: 'Adicione o selo «Encontranos en Hospeda» ao seu site'
        },
        body: {
            es: 'Cada ficha (alojamiento, comercio o experiencia) tiene ahora la página «Badge para tu web», enlazada desde su hub. Elegís el color (claro u oscuro) y el tamaño (chico, mediano o grande), mirás la vista previa y copiás con un botón el código HTML. Quien lo toca llega a tu ficha, y tu web suma un enlace a ella. Hay instrucciones para WordPress, Wix y otras webs, y si la ficha no está publicada, la página te pide publicarla primero.',
            en: 'Every listing (accommodation, business or experience) now has a «Website badge» page, linked from its hub. You pick the color (light or dark) and the size (small, medium or large), see a preview and copy the HTML code with one button. Whoever taps it lands on your listing, and your website gains a link to it. There are instructions for WordPress, Wix and other sites, and if the listing is not published, the page asks you to publish it first.',
            pt: 'Cada anúncio (hospedagem, comércio ou experiência) agora tem a página «Selo para o seu site», ligada a partir do seu hub. Você escolhe a cor (clara ou escura) e o tamanho (pequeno, médio ou grande), vê a pré-visualização e copia o código HTML com um botão. Quem tocar nele chega ao seu anúncio, e o seu site ganha um link para ele. Há instruções para WordPress, Wix e outros sites, e se o anúncio não estiver publicado, a página pede para publicá-lo primeiro.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5365
    {
        id: '2026-12-19-accommodation-extra-one-listing',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Sumá un solo alojamiento extra a tu plan',
            en: 'Add just one extra accommodation to your plan',
            pt: 'Adicione apenas uma hospedagem extra ao seu plano'
        },
        body: {
            es: 'En Complementos ahora podés sumar de a un alojamiento más, sin tener que comprar el pack de cinco. Se renueva cada mes junto con tu suscripción.',
            en: 'In Add-ons you can now add one more accommodation at a time, without having to buy the pack of five. It renews every month along with your subscription.',
            pt: 'Em Complementos, agora você pode adicionar uma hospedagem de cada vez, sem precisar comprar o pacote de cinco. Ele é renovado todos os meses junto com a sua assinatura.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5421
    {
        id: '2026-12-22-emails-and-preferences-in-your-language',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Correos y preferencias completos en tu idioma',
            en: 'Emails and preferences fully in your language',
            pt: 'E-mails e preferências totalmente no seu idioma'
        },
        body: {
            es: 'Si usás Hospeda en inglés o portugués, el pie de los correos y las ayudas de tus preferencias ya salen en tu idioma. Además, la página para dejar de recibir avisos de un evento dice lo mismo que el correo.',
            en: 'If you use Hospeda in English or Portuguese, the footer of our emails and the help texts in your preferences now appear in your language. The page to stop receiving notices about an event also says the same as the email.',
            pt: 'Se você usa a Hospeda em inglês ou português, o rodapé dos e-mails e os textos de ajuda das suas preferências agora aparecem no seu idioma. A página para deixar de receber avisos de um evento também diz o mesmo que o e-mail.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5406
    {
        id: '2026-12-21-plan-prices-for-search-engines',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los precios de los planes, visibles para los buscadores',
            en: 'Plan prices are now visible to search engines',
            pt: 'Os preços dos planos agora são visíveis para os buscadores'
        },
        body: {
            es: 'Las páginas de planes (anfitriones, comer y salir, experiencias y turistas) ahora publican el precio de cada plan pago para los buscadores, leído siempre del catálogo vigente.',
            en: 'The plans pages (hosts, food & nightlife, experiences and tourists) now publish the price of each paid plan for search engines, always read from the current catalog.',
            pt: 'As páginas de planos (anfitriões, comer e sair, experiências e turistas) agora publicam o preço de cada plano pago para os buscadores, sempre lido do catálogo vigente.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5412
    {
        id: '2026-12-21-plan-prices-monthly-annual-offers',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Precio mensual y anual de cada plan, por separado para los buscadores',
            en: 'Monthly and annual plan prices listed separately for search engines',
            pt: 'Preço mensal e anual de cada plano, separados para os buscadores'
        },
        body: {
            es: 'Cada plan pago ahora informa su precio mensual y su precio anual como ofertas distintas, así los buscadores pueden mostrar cada opción por separado.',
            en: 'Each paid plan now reports its monthly price and its annual price as separate offers, so search engines can show each option on its own.',
            pt: 'Cada plano pago agora informa seu preço mensal e seu preço anual como ofertas distintas, para que os buscadores possam mostrar cada opção separadamente.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5415
    {
        id: '2026-12-22-travel-guides-facts-corrected',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Datos corregidos en las guías de viaje',
            en: 'Facts corrected in the travel guides',
            pt: 'Dados corrigidos nos guias de viagem'
        },
        body: {
            es: 'Revisamos las guías de viaje y sacamos datos falsos o dudosos. Por ejemplo, la citricultura ya no se ubica en Chajarí y se eliminó la frase de «la cocina más grande del mundo».',
            en: 'We reviewed the travel guides and removed false or doubtful facts. For example, citrus farming is no longer placed in Chajarí and the «biggest kitchen in the world» claim is gone.',
            pt: 'Revisamos os guias de viagem e retiramos dados falsos ou duvidosos. Por exemplo, a citricultura deixou de ser situada em Chajarí e a frase «a maior cozinha do mundo» foi removida.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5430
    {
        id: '2026-12-22-travel-guides-claims-reviewed',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Más precisión en las guías: títulos, fiestas y vuelos',
            en: 'More accuracy in the guides: titles, festivals and flights',
            pt: 'Mais precisão nos guias: títulos, festas e voos'
        },
        body: {
            es: 'Seguimos corrigiendo las guías: Concepción del Uruguay ya no figura como «capital de la Confederación», se quitó una fiesta nacional de los cítricos que no existe y se aclararon los datos sobre vuelos chárter.',
            en: 'We kept fixing the guides: Concepción del Uruguay is no longer called «capital of the Confederation», a non-existent national citrus festival was removed and the charter flight details were clarified.',
            pt: 'Continuamos corrigindo os guias: Concepción del Uruguay deixou de ser chamada de «capital da Confederação», foi removida uma festa nacional dos cítricos que não existe e os dados sobre voos fretados foram esclarecidos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5409
    {
        id: '2026-12-21-hidden-destinations-not-found',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los destinos ocultos o en revisión ya no aparecen en el sitio',
            en: 'Hidden or in-review destinations no longer show up on the site',
            pt: 'Os destinos ocultos ou em revisão não aparecem mais no site'
        },
        body: {
            es: 'Los destinos que están pendientes de revisión u ocultos, o que dependen de un departamento oculto, dejaron de mostrarse en todo el sitio. Si alguien entra a su dirección, ve que no se encuentra.',
            en: 'Destinations that are pending review or hidden, or that belong to a hidden department, no longer appear anywhere on the site. Anyone opening their address sees a not found page.',
            pt: 'Os destinos que estão pendentes de revisão ou ocultos, ou que pertencem a um departamento oculto, deixaram de aparecer em todo o site. Quem abrir o endereço vê que a página não foi encontrada.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5417
    {
        id: '2026-12-22-assistant-skips-hidden-destinations',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El asistente de búsqueda no sugiere destinos ocultos',
            en: 'The search assistant no longer suggests hidden destinations',
            pt: 'O assistente de busca não sugere destinos ocultos'
        },
        body: {
            es: 'El asistente de búsqueda con IA ya no recomienda destinos que están pendientes de revisión u ocultos.',
            en: 'The AI search assistant no longer recommends destinations that are pending review or hidden.',
            pt: 'O assistente de busca com IA não recomenda mais destinos que estão pendentes de revisão ou ocultos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5410
    {
        id: '2026-12-21-seo-per-language-admin',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EDITOR', 'ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'SEO propio por idioma en destinos, eventos y notas',
            en: 'Separate SEO per language for destinations, events and posts',
            pt: 'SEO próprio por idioma em destinos, eventos e posts'
        },
        body: {
            es: 'En el panel, los destinos, eventos y notas tienen título y descripción SEO por idioma, con pestañas ES, EN y PT en el editor de SEO. Las páginas en inglés y portugués usan esos textos.',
            en: 'In the admin, destinations, events and posts have an SEO title and description per language, with ES, EN and PT tabs in the SEO editor. The English and Portuguese pages use those texts.',
            pt: 'No painel, destinos, eventos e posts têm título e descrição de SEO por idioma, com abas ES, EN e PT no editor de SEO. As páginas em inglês e português usam esses textos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5432
    {
        id: '2026-12-22-seo-editor-keeps-other-language',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EDITOR', 'ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Guardar el SEO en un idioma ya no pisa el otro',
            en: 'Saving SEO in one language no longer overwrites the other',
            pt: 'Salvar o SEO em um idioma não sobrescreve mais o outro'
        },
        body: {
            es: 'Al guardar el editor de SEO en un idioma, el otro idioma ya no se pisa ni queda congelado. El SEO manual ahora se guarda junto con el contenido.',
            en: 'Saving the SEO editor in one language no longer overwrites or freezes the other language. Manual SEO is now saved together with the content.',
            pt: 'Ao salvar o editor de SEO em um idioma, o outro idioma não é mais sobrescrito nem fica congelado. O SEO manual agora é salvo junto com o conteúdo.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5425
    {
        id: '2026-12-22-translate-now-includes-seo',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EDITOR', 'ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: '«Traducir ahora» también traduce el título y la descripción SEO',
            en: '«Translate now» also translates the SEO title and description',
            pt: '«Traduzir agora» também traduz o título e a descrição de SEO'
        },
        body: {
            es: 'El botón «Traducir ahora» y la traducción masiva ahora traducen también el título y la descripción SEO al inglés y al portugués, respetando los límites de largo.',
            en: 'The «Translate now» button and the bulk translation now also translate the SEO title and description into English and Portuguese, within length limits.',
            pt: 'O botão «Traduzir agora» e a tradução em massa agora também traduzem o título e a descrição de SEO para inglês e português, respeitando os limites de tamanho.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5431
    {
        id: '2026-12-22-ai-seo-refreshes-manual-kept',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EDITOR', 'ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'El SEO traducido por IA se actualiza y el manual se respeta',
            en: 'AI-translated SEO refreshes and manual SEO is kept',
            pt: 'O SEO traduzido por IA é atualizado e o manual é respeitado'
        },
        body: {
            es: 'Cuando cambia el texto en español, el SEO traducido por IA se actualiza solo. Lo que escribas a mano en el editor queda como manual y la IA nunca lo pisa.',
            en: 'When the Spanish text changes, the AI-translated SEO refreshes on its own. Whatever you write by hand in the editor stays manual and the AI never overwrites it.',
            pt: 'Quando o texto em espanhol muda, o SEO traduzido por IA é atualizado sozinho. O que você escrever à mão no editor fica como manual e a IA nunca o sobrescreve.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5436
    {
        id: '2026-12-22-bulk-translation-retranslates-old-ai',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'La traducción masiva retraduce una vez las traducciones viejas de IA',
            en: 'Bulk translation re-translates old AI translations once',
            pt: 'A tradução em massa retraduz uma vez as traduções antigas de IA'
        },
        body: {
            es: 'La traducción masiva vuelve a traducir, una sola vez, las traducciones de IA más antiguas que no tenían huella del texto original. Así quedan sincronizadas de ahora en más.',
            en: 'The bulk translation re-translates, just once, the older AI translations that had no fingerprint of the source text. From now on they stay in sync.',
            pt: 'A tradução em massa retraduz, uma única vez, as traduções de IA mais antigas que não tinham impressão digital do texto original. Daqui em diante elas ficam sincronizadas.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5416
    {
        id: '2026-12-22-accommodation-filter-chips-from-url',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Quitá cada filtro de alojamientos con un solo clic',
            en: 'Remove each accommodation filter with a single click',
            pt: 'Remova cada filtro de hospedagens com um só clique'
        },
        body: {
            es: 'Si entrás a los alojamientos con filtros ya aplicados (huéspedes, dormitorios, baños, calificación máxima o moneda), el panel de filtros ahora muestra el contador y un chip por cada uno. Con la × de cada chip lo quitás y la búsqueda se actualiza.',
            en: 'If you open accommodations with filters already applied (guests, bedrooms, bathrooms, maximum rating or currency), the filter panel now shows the counter and a chip for each one. Use the × on a chip to remove it and the search updates.',
            pt: 'Se você abrir as hospedagens com filtros já aplicados (hóspedes, quartos, banheiros, avaliação máxima ou moeda), o painel de filtros agora mostra o contador e um chip para cada um. Use o × de cada chip para removê-lo e a busca é atualizada.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5360
    {
        id: '2026-12-19-more-accurate-destination-guide-info',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Información más precisa en destinos y guías',
            en: 'More accurate information in destinations and guides',
            pt: 'Informações mais precisas em destinos e guias'
        },
        body: {
            es: 'Corregimos datos en notas del blog, eventos y textos de alojamientos. Por ejemplo, la Fiesta Nacional de la Citricultura se hace en Concordia, la de Chajarí es la Provincial, y Liebig ya no figura como «la cocina más grande del mundo».',
            en: 'We fixed details in blog posts, events and accommodation texts. For example, the National Citrus Festival takes place in Concordia, the one in Chajarí is the Provincial one, and Liebig is no longer called «the biggest kitchen in the world».',
            pt: 'Corrigimos dados em posts do blog, eventos e textos de hospedagens. Por exemplo, a Festa Nacional da Citricultura acontece em Concordia, a de Chajarí é a Provincial, e Liebig deixou de ser chamada de «a maior cozinha do mundo».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5366
    {
        id: '2026-12-19-main-destinations-guides-events-translated',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Destinos, guías y eventos principales, en portugués e inglés',
            en: 'Main destinations, guides and events in Portuguese and English',
            pt: 'Principais destinos, guias e eventos em português e inglês'
        },
        body: {
            es: 'Los destinos principales (Ceibas, Villaguay, Larroque, San Justo, Urdinarrain y Concepción del Uruguay), 5 guías de viaje (Cómo llegar a la Costa del Uruguay, Pesca deportiva, Colonias de inmigrantes, Ruta del vino y Parque Nacional El Palmar) y los eventos principales ya están traducidos por completo al portugués y al inglés.',
            en: 'The main destinations (Ceibas, Villaguay, Larroque, San Justo, Urdinarrain and Concepción del Uruguay), 5 travel guides (Getting to the Uruguay River coast, Sport fishing, Immigrant colonies, Wine route and El Palmar National Park) and the main events are now fully translated into Portuguese and English.',
            pt: 'Os principais destinos (Ceibas, Villaguay, Larroque, San Justo, Urdinarrain e Concepción del Uruguay), 5 guias de viagem (Como chegar à costa do rio Uruguai, Pesca esportiva, Colônias de imigrantes, Rota do vinho e Parque Nacional El Palmar) e os principais eventos já estão totalmente traduzidos para o português e o inglês.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5353, #5369
    {
        id: '2026-12-19-entre-rios-departments-pages',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Nuevas páginas para los departamentos de Entre Ríos',
            en: 'New pages for the departments of Entre Ríos',
            pt: 'Novas páginas para os departamentos de Entre Ríos'
        },
        body: {
            es: '10 departamentos de Entre Ríos tienen su propia página, con preguntas frecuentes verificadas (distancias, fiestas, termas) y el listado de sus localidades. Además, cada destino muestra en su ruta de navegación el departamento al que pertenece, y la página de Entre Ríos lista todos sus destinos.',
            en: '10 departments of Entre Ríos now have their own page, with verified FAQs (distances, festivals, hot springs) and a list of their towns. Each destination also shows its department in the breadcrumb, and the Entre Ríos page lists all its destinations.',
            pt: '10 departamentos de Entre Ríos agora têm sua própria página, com perguntas frequentes verificadas (distâncias, festas, termas) e a lista de suas localidades. Além disso, cada destino mostra na trilha de navegação o departamento a que pertence, e a página de Entre Ríos lista todos os seus destinos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5370
    {
        id: '2026-12-19-single-short-destination-links',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Links de destinos más cortos para compartir',
            en: 'Shorter destination links to share',
            pt: 'Links de destinos mais curtos para compartilhar'
        },
        body: {
            es: 'Los links largos de los destinos ahora te llevan a la dirección corta, por ejemplo /es/destinos/chajari/. Cada destino tiene una sola dirección, más limpia para compartir.',
            en: 'The long destination links now take you to the short address, for example /en/destinos/chajari/. Each destination has a single address, cleaner to share.',
            pt: 'Os links longos dos destinos agora levam você ao endereço curto, por exemplo /pt/destinos/chajari/. Cada destino tem um único endereço, mais limpo para compartilhar.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5382
    {
        id: '2026-12-20-content-links-keep-your-language',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los links dentro de las guías respetan tu idioma',
            en: 'Links inside guides keep your language',
            pt: 'Os links dentro dos guias respeitam o seu idioma'
        },
        body: {
            es: 'Los links dentro de las guías y del contenido te mantienen en el idioma que estás leyendo. El idioma solo cambia cuando usás el selector de idioma.',
            en: 'Links inside guides and content keep you in the language you are reading. The language only changes when you use the language selector.',
            pt: 'Os links dentro dos guias e do conteúdo mantêm você no idioma que está lendo. O idioma só muda quando você usa o seletor de idioma.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5383
    {
        id: '2026-12-20-presentation-pages-spanish-only',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Las páginas de /presentacion existen solo en español',
            en: 'The /presentacion pages exist only in Spanish',
            pt: 'As páginas de /presentacion existem apenas em espanhol'
        },
        body: {
            es: 'Las páginas comerciales de /presentacion están únicamente en español. Si entrás por /en/ o /pt/, te redirigen automáticamente a /es/.',
            en: 'The /presentacion sales pages exist only in Spanish. If you open them under /en/ or /pt/, you are automatically redirected to /es/.',
            pt: 'As páginas comerciais de /presentacion existem apenas em espanhol. Se você acessar por /en/ ou /pt/, será redirecionado automaticamente para /es/.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5381, #5384, #5380
    {
        id: '2026-12-20-venue-event-reminder-email',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Seguí tus locales y enterate de sus eventos',
            en: 'Follow venues and keep up with their events',
            pt: 'Siga seus locais e fique por dentro dos eventos'
        },
        body: {
            es: 'En las fichas de «Comer y salir» que ofrecen avisos ahora podés tocar «Seguir», o «Avisame» en un evento puntual, y ver todo en Mi cuenta → «Avisos de locales». Con «Avisame» te mandamos un recordatorio por mail: el día anterior a las 18:00 si el evento es antes de las 15:00, o el mismo día a las 12:00 si es más tarde. Trae la fecha, la hora, el local, el enlace a la ficha y «Comprar entrada» cuando el evento la tiene. Llega en tu idioma y podés dejar de recibir avisos de ese evento desde el enlace del mail. En los eventos semanales te avisamos solo de la próxima fecha.',
            en: 'On «Food & nightlife» venue pages that offer notices you can now tap «Follow», or «Notify me» on a single event, and see it all in My account → «Venue notices». With «Notify me» we send you a reminder email: the day before at 18:00 if the event is before 15:00, or the same day at 12:00 if it is later. It includes the date, the time, the venue, a link to the listing and «Buy tickets» when the event has one. It arrives in your language, and you can stop receiving notices for that event from the link in the email. For weekly events, we only remind you of the next date.',
            pt: 'Nas páginas de «Comer e sair» que oferecem avisos, agora você pode tocar em «Seguir», ou em «Me avise» em um evento específico, e ver tudo em Minha conta → «Avisos de locais». Com «Me avise», enviamos um lembrete por e-mail: no dia anterior às 18:00 se o evento for antes das 15:00, ou no mesmo dia às 12:00 se for mais tarde. Ele traz a data, o horário, o estabelecimento, o link da ficha e «Comprar ingresso» quando o evento tem um. Chega no seu idioma e você pode parar de receber avisos desse evento pelo link do e-mail. Nos eventos semanais, avisamos apenas da próxima data.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5365, #5335
    {
        id: '2026-12-19-experience-departures-addons',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['EXPERIENCE_OWNER'],
        section: 'experience',
        title: {
            es: 'Publicá salidas con cupo en tus experiencias',
            en: 'Publish scheduled departures with limited spots for your experiences',
            pt: 'Publique saídas com vagas limitadas nas suas experiências'
        },
        body: {
            es: 'Ahora podés publicar salidas programadas con fecha, hora y cupo: las cargás en «Salidas programadas» y se ven en tu ficha en «Próximas salidas». Los planes Pro y Premium ya las incluyen. Con el plan Básico podés contratar el complemento «Salidas con cupo», hasta 5 salidas próximas. Si ya activaste las salidas, podés sumar «Salidas extra (+5)» para ampliar tu tope de a 5.',
            en: 'You can now publish scheduled departures with a date, time and capacity: you add them in «Scheduled departures» and they show on your listing under «Upcoming departures». The Pro and Premium plans already include them. On the Basic plan you can buy the «Departures with capacity» add-on, up to 5 upcoming departures. Once departures are enabled, you can add «Extra departures (+5)» to raise your cap by 5.',
            pt: 'Agora você pode publicar saídas programadas com data, horário e vagas: você as cadastra em «Saídas programadas» e elas aparecem no seu anúncio em «Próximas saídas». Os planos Pro e Premium já as incluem. No plano Básico, você pode contratar o complemento «Saídas com vagas», até 5 saídas próximas. Se você já ativou as saídas, pode adicionar «Saídas extras (+5)» para ampliar seu limite de 5 em 5.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5316, #5289, #5362
    {
        id: '2026-12-16-ai-search-results-preview-venues-experiences',
        publishedAt: 'on-promotion',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Buscá con IA y mirá los primeros resultados ahí mismo',
            en: 'Search with AI and see the first results right there',
            pt: 'Busque com IA e veja os primeiros resultados ali mesmo'
        },
        body: {
            es: 'Ahora podés buscar con IA también en «Comer y salir» y en «Experiencias», describiendo lo que querés. En esas dos secciones y en alojamientos, el panel muestra una vista previa de los 3 primeros resultados, con foto, nombre y un dato clave como el tipo o el precio («Desde $ 6.500 por persona»). Con «Ver todos» abrís el listado con los mismos filtros y los mismos primeros resultados, en el mismo orden. Si no hay resultados, el panel te lo dice y te ofrece «Ver todos» o reformular la búsqueda.',
            en: 'You can now search with AI in «Food & nightlife» and «Experiences» too, by describing what you want. In those two sections and in accommodations, the panel shows a preview of the first 3 results, with photo, name and a key fact such as the type or the price («From $ 6,500 per person»). «See all» opens the full results list with the same filters and the same first results, in the same order. When there are no results, the panel says so and offers «See all» or to rephrase your search.',
            pt: 'Agora você também pode buscar com IA em «Comer e sair» e em «Experiências», descrevendo o que quer. Nessas duas seções e em hospedagens, o painel mostra uma prévia dos 3 primeiros resultados, com foto, nome e um dado importante, como o tipo ou o preço («A partir de $ 6.500 por pessoa»). Com «Ver tudo» você abre a lista com os mesmos filtros e os mesmos primeiros resultados, na mesma ordem. Se não houver resultados, o painel avisa e oferece «Ver tudo» ou reformular a busca.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5342
    {
        id: '2026-12-18-referral-updates-in-my-account',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Te avisamos en Mi cuenta cuando avanza un referido',
            en: 'My account tells you when a referral moves forward',
            pt: 'Minha conta avisa quando uma indicação avança'
        },
        body: {
            es: 'Cuando alguien que invitaste se registra o paga, en «Para atender» de Mi cuenta aparece «Novedades de tus referidos», con un número que también ves en el menú. Al tocarlo vas a Referidos, donde las filas que cambiaron desde tu última visita están marcadas «Nuevo».',
            en: 'When someone you invited signs up or pays, «Referral updates» appears under «To take care of» in My account, with a count you also see in the menu. Tap it to go to Referrals, where the rows that changed since your last visit are marked «New».',
            pt: 'Quando alguém que você convidou se cadastra ou paga, aparece «Novidades dos seus indicados» em «Para resolver» de Minha conta, com um número que você também vê no menu. Ao tocar, você vai para Indicações, onde as linhas que mudaram desde a sua última visita estão marcadas como «Novo».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5341
    {
        id: '2026-12-18-checkout-shows-discounted-first-payment',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El checkout muestra cuánto pagás con tu descuento',
            en: 'Checkout shows what you pay with your discount',
            pt: 'O checkout mostra quanto você paga com seu desconto'
        },
        body: {
            es: 'Si tenés un código de descuento, escribilo y tocá «Aplicar»: el resumen de la suscripción te muestra al instante cuánto pagás en el primer pago y cuánto desde el segundo. Si llegaste con un enlace de referido, el 50% de descuento en tu primer pago mensual ya aparece aplicado.',
            en: 'If you have a discount code, type it and tap «Apply»: the subscription summary instantly shows what you pay on the first payment and from the second one on. If you arrived through a referral link, the 50% discount on your first monthly payment already shows as applied.',
            pt: 'Se você tem um código de desconto, digite-o e toque em «Aplicar»: o resumo da assinatura mostra na hora quanto você paga no primeiro pagamento e quanto a partir do segundo. Se você chegou por um link de indicação, o desconto de 50% no primeiro pagamento mensal já aparece aplicado.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5285
    {
        id: '2026-12-16-referral-program-free-month',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Invitá a un colega y ganá un mes gratis',
            en: 'Invite a colleague and earn a free month',
            pt: 'Convide um colega e ganhe um mês grátis'
        },
        body: {
            es: 'Si tenés una suscripción paga activa o estás en tu prueba gratis, ahora tenés una sección «Referidos» en Mi cuenta (`/mi-cuenta/referidos/`). Ahí encontrás tu enlace personal con un botón para copiarlo, un botón «Compartir por WhatsApp» y un contador con tus meses aplicados, pendientes y los que todavía te quedan este año (hasta 6 por año).\n\nCuando alguien se registra con tu enlace y paga, ganás 1 mes gratis: tu suscripción se pausa ese mes y seguís con el servicio. Si todavía estás en prueba gratis, en lugar del mes recibís 30 días más de prueba.',
            en: 'If you have an active paid subscription or are in your free trial, you now have a «Referrals» section in My account (`/mi-cuenta/referidos/`). There you find your personal link with a Copy button, a «Share on WhatsApp» button, and a counter of your applied months, pending months and the months you still have available this year (up to 6 per year).\n\nWhen someone signs up with your link and pays, you earn 1 free month: your subscription is paused for that month and you keep the service. If you are still in your free trial, you get 30 more trial days instead of the month.',
            pt: 'Se você tem uma assinatura paga ativa ou está no período de teste grátis, agora tem uma seção «Indicações» em Minha conta (`/mi-cuenta/referidos/`). Lá você encontra seu link pessoal com um botão para copiá-lo, um botão «Compartilhar no WhatsApp» e um contador com seus meses aplicados, pendentes e os que ainda restam neste ano (até 6 por ano).\n\nQuando alguém se cadastra pelo seu link e paga, você ganha 1 mês grátis: sua assinatura fica pausada nesse mês e você continua com o serviço. Se você ainda está no teste grátis, em vez do mês recebe mais 30 dias de teste.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5301, #5320
    {
        id: '2026-12-16-referral-discount-and-first-payment-promo-codes',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: '50% de descuento en tu primer pago si te registrás con un enlace de referido',
            en: '50% off your first payment when you sign up with a referral link',
            pt: '50% de desconto no seu primeiro pagamento se você se cadastrar com um link de indicação'
        },
        body: {
            es: 'Si te registrás desde el enlace de un cliente, ves «50% de descuento en tu primer pago mensual» en el registro y en la página de planes, y pagás la mitad en ese primer pago mensual. Desde el segundo mes pagás el precio normal. Los planes anuales no tienen descuento por referido, y la pantalla te lo aclara.\n\nAdemás, cualquier código promocional que escribas al pagar ahora se aplica desde el primer cobro. Por ejemplo, un código del 20% convirtió un plan mensual de $18.000 en $14.400 en el primer pago.',
            en: "If you sign up from a customer's link, you see «50% off your first monthly payment» on the signup and plans pages, and you pay half on that first monthly payment. From the second month on you pay the normal price. Annual plans have no referral discount, and the screen says so.\n\nAlso, any promo code you type at checkout now applies from the very first charge. For example, a 20% code turned an $18,000 monthly plan into $14,400 on the first payment.",
            pt: 'Se você se cadastrar pelo link de um cliente, vê «50% de desconto no seu primeiro pagamento mensal» no cadastro e na página de planos, e paga metade nesse primeiro pagamento mensal. A partir do segundo mês você paga o preço normal. Os planos anuais não têm desconto por indicação, e a tela deixa isso claro.\n\nAlém disso, qualquer código promocional digitado no pagamento agora vale desde a primeira cobrança. Por exemplo, um código de 20% transformou um plano mensal de $18.000 em $14.400 no primeiro pagamento.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5294
    {
        id: '2026-12-16-google-calendar-pick-and-instant-sync',
        publishedAt: 'on-promotion',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Elegí qué calendario de Google sincronizar con tu alojamiento',
            en: 'Choose which Google calendar to sync with your listing',
            pt: 'Escolha qual calendário do Google sincronizar com sua hospedagem'
        },
        body: {
            es: 'Al conectar Google Calendar ahora elegís cuál de tus calendarios usar, podés ver cuál está sincronizado y cambiarlo después sin volver a conectar. Si no encontramos reservas, te avisamos para que revises que sea el correcto.\n\nCualquier calendario externo que conectes (Google, Airbnb, Booking u otro) se sincroniza al instante y tu calendario de ocupación se actualiza en pantalla sin recargar. Además, ahora trae los días ya pasados del mes y las estadías en curso desde su fecha de inicio real.',
            en: 'When you connect Google Calendar you now choose which of your calendars to use, see which one is synced, and change it later without reconnecting. If we find no bookings, we let you know so you can check it is the right one.\n\nAny external calendar you connect (Google, Airbnb, Booking or another) syncs right away and your occupancy calendar updates on screen without reloading. It also now brings in the past days of the month and ongoing stays from their real start date.',
            pt: 'Ao conectar o Google Calendar, agora você escolhe qual dos seus calendários usar, vê qual está sincronizado e pode trocá-lo depois sem reconectar. Se não encontrarmos reservas, avisamos para você conferir se é o calendário certo.\n\nQualquer calendário externo que você conectar (Google, Airbnb, Booking ou outro) sincroniza na hora e seu calendário de ocupação atualiza na tela sem recarregar. Além disso, agora ele traz os dias já passados do mês e as estadias em andamento desde a data de início real.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4938, #4946
    {
        id: '2026-12-05-mobile-navigation-redesign',
        publishedAt: '2026-12-13T07:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Nueva navegación en el celular: botón «Menú», pestañas en Mi cuenta y Mis negocios',
            en: 'New mobile navigation: a «Menu» button, tabs in My account and My businesses',
            pt: 'Nova navegação no celular: botão «Menu», abas em Minha conta e Meus negócios'
        },
        body: {
            es: 'En el celular, el avatar y el menú hamburguesa se reemplazaron por un solo botón **Menú**, con un contador rojo de lo que tenés para atender: mensajes sin leer, reseñas para responder y usos de beneficios para confirmar. Adentro encontrás «Ir a mi cuenta», las secciones del sitio y Publicar.\n\nTodas las páginas de Mi cuenta tienen abajo una barra de pestañas: Inicio, Mis negocios, Mis viajes y Mi perfil. Se esconde cuando bajás y vuelve cuando subís. Si publicás en Hospeda, **Mis negocios** junta todas tus fichas (alojamientos, locales y experiencias) en un solo lugar, y cada ficha tiene su página con lo que tenés para atender, el acceso para editarla, sus herramientas y «Ver la ficha como la ven los turistas».',
            en: 'On your phone, the avatar and the hamburger menu are replaced by a single **Menu** button, with a red counter of what needs your attention: unread messages, reviews to answer and benefit usages to confirm. Inside you find «Go to my account», the site sections and Publish.\n\nEvery My account page has a tab bar at the bottom: Home, My businesses, My trips and My profile. It hides when you scroll down and comes back when you scroll up. If you publish on Hospeda, **My businesses** gathers all your listings (accommodations, venues and experiences) in one place, and each listing has its own page with what needs your attention, the way in to edit it, its tools and «See the listing as tourists see it».',
            pt: 'No celular, o avatar e o menu de hambúrguer foram substituídos por um único botão **Menu**, com um contador vermelho do que você tem para resolver: mensagens não lidas, avaliações para responder e usos de benefícios para confirmar. Dentro você encontra «Ir para minha conta», as seções do site e Publicar.\n\nTodas as páginas de Minha conta têm embaixo uma barra de abas: Início, Meus negócios, Minhas viagens e Meu perfil. Ela se esconde quando você rola para baixo e volta quando você rola para cima. Se você publica no Hospeda, **Meus negócios** reúne todos os seus anúncios (hospedagens, locais e experiências) em um só lugar, e cada anúncio tem sua página com o que você tem para resolver, o acesso para editá-lo, suas ferramentas e «Ver o anúncio como os turistas veem».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5142, #5178, #5114, #5135
    {
        id: '2026-12-12-addon-store-unified',
        publishedAt: '2026-12-13T06:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Todos los complementos en una sola tienda, con a qué y cómo aplica cada uno',
            en: 'All add-ons in one store, showing what each one applies to',
            pt: 'Todos os complementos em uma só loja, mostrando a que se aplica cada um'
        },
        body: {
            es: 'En **Mi suscripción → Complementos** ya no hay una sección por vertical: todos los complementos están juntos, cada uno con su etiqueta de vertical (Alojamiento, Comer y salir, Experiencias) y de alcance (por ficha, por suscripción o por cuenta), y podés filtrarlos por vertical. Si hay un solo destino posible, se elige solo y te mostramos cuál antes de pagar.\n\n**Tus complementos activos** ahora muestra a qué se aplica cada uno, su precio y la fecha de la próxima renovación. Al volver de Mercado Pago, el complemento que pagaste aparece solo, sin recargar la página. Un complemento que ya tenés se ve en la tienda marcado como «Activo», y para darlo de baja la confirmación se abre con el foco en «Cancelar», así un doble clic no lo cancela sin que lo leas.',
            en: 'In **My subscription → Add-ons** there is no longer one section per vertical: all add-ons are together, each with its vertical label (Accommodation, Food & nightlife, Experiences) and its scope label (per listing, per subscription or per account), and you can filter them by vertical. When there is only one possible destination, it is picked for you and we show it to you before you pay.\n\n**Your active add-ons** now shows what each one applies to, its price and its next renewal date. When you come back from Mercado Pago, the add-on you paid for shows up by itself, without reloading the page. An add-on you already have is marked «Active» in the store, and when you withdraw one, the confirmation opens with the focus on «Cancel», so a double click cannot withdraw it before you read it.',
            pt: 'Em **Minha assinatura → Complementos** não há mais uma seção por vertical: todos os complementos ficam juntos, cada um com sua etiqueta de vertical (Hospedagem, Comer e sair, Experiências) e de alcance (por anúncio, por assinatura ou por conta), e você pode filtrá-los por vertical. Quando há um só destino possível, ele é escolhido sozinho e mostramos qual é antes de você pagar.\n\n**Seus complementos ativos** agora mostra a que se aplica cada um, o preço e a data da próxima renovação. Ao voltar do Mercado Pago, o complemento que você pagou aparece sozinho, sem recarregar a página. Um complemento que você já tem aparece na loja marcado como «Ativo», e para cancelá-lo a confirmação abre com o foco em «Voltar», assim um clique duplo não o cancela sem que você leia.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5027
    {
        id: '2026-12-09-assistant-explains-limits-and-links',
        publishedAt: '2026-12-13T05:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si tu asistente de IA no puede hacer algo, te explica por qué y te lleva al lugar exacto del panel',
            en: 'If your AI assistant cannot do something, it explains why and takes you to the exact place in the panel',
            pt: 'Se o seu assistente de IA não puder fazer algo, ele explica por quê e leva você ao lugar exato do painel'
        },
        body: {
            es: 'Si le pedís a tu asistente de IA conectado algo que no puede hacer desde el chat, como cambiar el nombre de una ficha, las fotos, el plan, los pagos o los precios, te explica que es una decisión de Hospeda, por qué, y te deja el enlace a la sección exacta del panel donde lo hacés vos (si es de tu ficha, a la sección exacta del editor).\n\nTambién te puede decir los precios actuales de los planes de tu vertical, cambiar el nivel de precios de tu local (Económico, Moderado, Elevado, Premium) con una vista previa para confirmar, y avisarte si una ficha está completa para publicarse (fotos, fechas bloqueadas).',
            en: 'If you ask your connected AI assistant for something it cannot do from the chat, such as changing a listing name, photos, your plan, payments or prices, it explains that it is a Hospeda decision and why, and gives you the link to the exact panel section where you do it yourself (for a listing, the exact section of the editor).\n\nIt can also tell you the current prices of your vertical plans, change the price level of your venue (Económico, Moderado, Elevado, Premium) with a preview for you to confirm, and tell you whether a listing is complete enough to publish (photos, blocked dates).',
            pt: 'Se você pedir ao seu assistente de IA conectado algo que ele não pode fazer pelo chat, como mudar o nome de um anúncio, as fotos, o plano, os pagamentos ou os preços, ele explica que é uma decisão do Hospeda e por quê, e deixa o link para a seção exata do painel onde você mesmo faz isso (se for do seu anúncio, a seção exata do editor).\n\nTambém pode dizer os preços atuais dos planos da sua vertical, mudar o nível de preços do seu local (Económico, Moderado, Elevado, Premium) com uma prévia para você confirmar, e avisar se um anúncio está completo para ser publicado (fotos, datas bloqueadas).'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5040, #5087
    {
        id: '2026-12-09-assistant-summary-by-date-range',
        publishedAt: '2026-12-13T04:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Pedile a tu asistente de IA el resumen del período que quieras',
            en: 'Ask your AI assistant for the summary of any period',
            pt: 'Peça ao seu assistente de IA o resumo do período que quiser'
        },
        body: {
            es: 'Si le preguntás a tu asistente de IA conectado «cómo me fue los últimos 15 días» o «resumen del mes pasado», las visitas y las reseñas nuevas del resumen cubren exactamente ese rango: los últimos N días hasta 90, este mes o el mes anterior. Siempre te aclara las fechas exactas. Las consultas sin responder y los favoritos muestran su valor actual.',
            en: 'If you ask your connected AI assistant «how did I do in the last 15 days» or «summary of last month», the views and new reviews in the summary cover exactly that range: the last N days up to 90, this month or the previous month. It always tells you the exact dates. Unanswered inquiries and favorites show their current value.',
            pt: 'Se você perguntar ao seu assistente de IA conectado «como fui nos últimos 15 dias» ou «resumo do mês passado», as visitas e as avaliações novas do resumo cobrem exatamente esse período: os últimos N dias até 90, este mês ou o mês anterior. Ele sempre informa as datas exatas. As consultas sem resposta e os favoritos mostram o valor atual.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5045, #5052, #5109
    {
        id: '2026-12-09-assistant-replies-to-reviews',
        publishedAt: '2026-12-13T03:18:33Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Respondé las reseñas de tu alojamiento desde tu asistente de IA',
            en: 'Reply to your accommodation reviews from your AI assistant',
            pt: 'Responda às avaliações da sua hospedagem pelo seu assistente de IA'
        },
        body: {
            es: 'Desde un asistente de IA conectado podés responder una reseña de tu alojamiento. Te muestra una vista previa con el texto exacto y un extracto de la reseña, y publica la respuesta solo cuando lo confirmás; si cancelás, se descarta. Las respuestas que frena el filtro de moderación quedan pendientes. También podés pedirle que te liste las reseñas que todavía no respondiste.',
            en: 'From a connected AI assistant you can reply to a review of your accommodation. It shows you a preview with the exact text and an excerpt of the review, and publishes the reply only when you confirm; if you cancel, it is discarded. Replies held back by the moderation filter stay pending. You can also ask it to list the reviews you have not answered yet.',
            pt: 'Em um assistente de IA conectado você pode responder a uma avaliação da sua hospedagem. Ele mostra uma prévia com o texto exato e um trecho da avaliação, e só publica a resposta quando você confirma; se você cancelar, ela é descartada. As respostas retidas pelo filtro de moderação ficam pendentes. Você também pode pedir que ele liste as avaliações que você ainda não respondeu.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5039, #5122
    {
        id: '2026-12-09-assistant-lists-promotions',
        publishedAt: '2026-12-13T02:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Consultá tus promociones desde tu asistente de IA',
            en: 'Check your promotions from your AI assistant',
            pt: 'Consulte suas promoções pelo seu assistente de IA'
        },
        body: {
            es: 'Los asistentes de IA conectados ahora te cuentan qué promociones tenés. Por defecto muestran las activas, y si se lo pedís también las pausadas, las vencidas o todas. De cada una te dicen a qué alojamiento, local o experiencia aplica, la franja horaria semanal si tiene, y te dan un enlace a la sección Promociones. Si la lista es larga, la recorre por páginas.',
            en: 'Connected AI assistants can now tell you which promotions you have. By default they show the active ones, and if you ask they also show the paused, the expired or all of them. For each one they tell you which accommodation, venue or experience it applies to and its weekly time slot if it has one, and give you a link to the Promotions section. If the list is long, they go through it page by page.',
            pt: 'Os assistentes de IA conectados agora contam quais promoções você tem. Por padrão mostram as ativas e, se você pedir, também as pausadas, as vencidas ou todas. De cada uma dizem a que hospedagem, local ou experiência se aplica e a faixa de horário semanal, se houver, e dão um link para a seção Promoções. Se a lista for longa, eles a percorrem página por página.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5134
    {
        id: '2026-12-11-whats-new-grouped-by-section',
        publishedAt: '2026-12-13T01:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Las novedades ahora vienen separadas por tipo de aviso',
            en: 'Hospeda updates now come grouped by type of listing',
            pt: 'As novidades agora vêm separadas por tipo de anúncio'
        },
        body: {
            es: 'El mail semanal de novedades agrupa lo nuevo en secciones como «Para tus alojamientos», «Para tus locales», «Para todos tus avisos» y «Como viajero», así encontrás rápido lo que te toca. En **Mi cuenta → Novedades de Hospeda** cada novedad muestra a qué aplica y podés filtrarlas por sección.',
            en: 'The weekly updates email groups what is new into sections such as «For your accommodations», «For your venues», «For all your listings» and «As a traveler», so you quickly find what applies to you. In **My account → Hospeda updates** each update shows what it applies to, and you can filter them by section.',
            pt: 'O e-mail semanal de novidades agrupa o que há de novo em seções como «Para as suas hospedagens», «Para os seus estabelecimentos», «Para todos os seus anúncios» e «Como viajante», para você encontrar rápido o que é para você. Em **Minha conta → Novidades do Hospeda** cada novidade mostra a que se aplica e você pode filtrá-las por seção.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5065, #5125, #5129
    {
        id: '2026-12-10-admin-web-separate-sessions',
        publishedAt: '2026-12-13T00:18:33Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'El panel de administración ahora tiene su propia sesión, separada de la web',
            en: 'The admin panel now has its own session, separate from the website',
            pt: 'O painel de administração agora tem sua própria sessão, separada do site'
        },
        body: {
            es: 'Podés estar logueado en el panel con una cuenta y en la web pública con otra, en el mismo navegador, y cerrar sesión en una no te saca de la otra. El panel tiene su propia pantalla de ingreso con email y contraseña; si te olvidás la contraseña, usás la recuperación de la web y volvés al ingreso del panel.\n\nLa primera vez tenés que volver a ingresar al panel: las sesiones anteriores se cierran una sola vez.',
            en: 'You can be signed in to the admin panel with one account and to the public website with another, in the same browser, and signing out of one does not sign you out of the other. The panel has its own sign-in page with email and password; if you forget your password, you use the website password recovery and then go back to the panel sign-in.\n\nThe first time, you will have to sign in to the panel again: the previous sessions are closed once.',
            pt: 'Você pode estar conectado no painel com uma conta e no site público com outra, no mesmo navegador, e sair de uma não desconecta você da outra. O painel tem sua própria tela de login com e-mail e senha; se você esquecer a senha, usa a recuperação do site e volta para o login do painel.\n\nNa primeira vez você precisará entrar de novo no painel: as sessões anteriores são encerradas uma única vez.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5074, #5121, #5123, #5124, #5050
    {
        id: '2026-12-10-weekly-whats-new-newsletter',
        publishedAt: '2026-12-12T23:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las novedades de Hospeda, una vez por semana en tu mail',
            en: 'Hospeda updates, once a week in your inbox',
            pt: 'As novidades do Hospeda, uma vez por semana no seu e-mail'
        },
        body: {
            es: 'Cada semana te mandamos por mail las novedades de Hospeda que te sirven. Si no hay nada nuevo, no te escribimos. Al final de cada mail encontrás «¿Querés ver todas las novedades? Miralas acá», que abre la lista completa en Mi cuenta. Cada resumen trae un link para dejar de recibir solo ese resumen sin darte de baja de todo; los que dejaste de recibir aparecen en Mi cuenta → Newsletter por mail, y desde ahí podés volver a recibirlos.',
            en: 'Every week we email you the Hospeda updates that are useful to you. If there is nothing new, we do not write. At the end of each email you will find «Want to see all the news? See them here», which opens the full list in My account. Each digest has a link to stop receiving only that digest without unsubscribing from everything; the ones you stopped receiving are listed in My account → Email newsletter, where you can turn them back on.',
            pt: 'Toda semana enviamos por e-mail as novidades do Hospeda que servem para você. Se não houver nada novo, não escrevemos. No final de cada e-mail você encontra «Quer ver todas as novidades? Veja aqui», que abre a lista completa em Minha conta. Cada resumo traz um link para deixar de receber só aquele resumo sem cancelar tudo; os que você deixou de receber aparecem em Minha conta → Newsletter por e-mail, e de lá você pode voltar a recebê-los.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5092, #5108
    {
        id: '2026-12-10-cloudinary-usage-alert',
        publishedAt: '2026-12-12T22:18:33Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Aviso cuando Cloudinary se acerca al tope del plan',
            en: 'An alert when Cloudinary nears the plan limit',
            pt: 'Um aviso quando o Cloudinary se aproxima do limite do plano'
        },
        body: {
            es: 'La nueva página **Uso de Cloudinary** muestra los créditos consumidos, medidos cada hora. Al llegar al 80 % te avisamos por email y en Sentry, una sola vez por día.',
            en: 'The new **Cloudinary Usage** page shows the credits used, measured every hour. At 80 % we alert you by email and in Sentry, once a day.',
            pt: 'A nova página **Uso do Cloudinary** mostra os créditos consumidos, medidos a cada hora. Ao chegar a 80 % avisamos você por e-mail e no Sentry, uma única vez por dia.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5075, #4978, #5113
    {
        id: '2026-12-10-advanced-stats-venues-experiences',
        publishedAt: '2026-12-12T21:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Mirá cuántas veces tocaron tus canales de contacto y cuántas personas guardaron tu ficha',
            en: 'See how many times your contact channels were tapped and how many people saved your listing',
            pt: 'Veja quantas vezes tocaram nos seus canais de contato e quantas pessoas salvaram seu anúncio'
        },
        body: {
            es: 'En **Contactos y favoritos**, dentro del panel de tus alojamientos, locales o experiencias, ves por período cuántas veces tocaron el teléfono, el WhatsApp, la web y tus otros canales de contacto, y cuántas personas guardaron tu ficha. Varios toques de la misma persona en media hora cuentan como uno.\n\nVienen incluidas en el plan Premium de cada vertical. Con Básico o Profesional las sumás con el complemento mensual **Estadísticas avanzadas** de tu vertical, para todas tus fichas de esa vertical.',
            en: 'In **Contacts and favorites**, inside the panel of your accommodations, venues or experiences, you see by period how many times the phone, WhatsApp, website and your other contact channels were tapped, and how many people saved your listing. Several taps from the same person within half an hour count as one.\n\nThey are included in the Premium plan of each vertical. With Basic or Professional you can add them with the monthly **Advanced statistics** add-on of your vertical, for all your listings in that vertical.',
            pt: 'Em **Contatos e favoritos**, dentro do painel das suas hospedagens, locais ou experiências, você vê por período quantas vezes tocaram no telefone, no WhatsApp, no site e nos seus outros canais de contato, e quantas pessoas salvaram seu anúncio. Vários toques da mesma pessoa em meia hora contam como um.\n\nEstão incluídas no plano Premium de cada vertical. Com Básico ou Profissional você pode somá-las com o complemento mensal **Estatísticas avançadas** da sua vertical, para todos os seus anúncios dessa vertical.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5080, #5146
    {
        id: '2026-12-10-listing-header-redesign',
        publishedAt: '2026-12-12T20:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas tienen un encabezado más claro',
            en: 'Listings have a clearer header',
            pt: 'Os anúncios têm um cabeçalho mais claro'
        },
        body: {
            es: 'En alojamientos, comer y salir y experiencias, el nombre ocupa todo el ancho y los botones de guardar, compartir y comparar quedan juntos al lado de la ubicación. En el celular esos botones están siempre a mano en la barra de abajo, y al bajar por la ficha el encabezado se achica a dos líneas: el nombre arriba y el tipo con la ubicación abajo.',
            en: 'On accommodation, eat & drink and experience listings, the name takes the full width and the save, share and compare buttons sit together next to the location. On your phone those buttons are always at hand in the bottom bar, and as you scroll the header shrinks to two lines: the name on top, and the type and location below.',
            pt: 'Em acomodações, comer e sair e experiências, o nome ocupa toda a largura e os botões de salvar, compartilhar e comparar ficam juntos ao lado da localização. No celular esses botões estão sempre à mão na barra de baixo, e ao rolar o anúncio o cabeçalho diminui para duas linhas: o nome em cima e o tipo com a localização embaixo.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5090, #5096
    {
        id: '2026-12-10-free-tourist-compares-two',
        publishedAt: '2026-12-12T19:18:33Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Con tu cuenta gratis ya podés comparar alojamientos',
            en: 'Your free account can now compare accommodations',
            pt: 'Sua conta grátis agora pode comparar acomodações'
        },
        body: {
            es: 'Tocá **Agregar a comparación** en una ficha: con tu cuenta gratis comparás alojamientos lado a lado, con un tope más chico que el de Turista VIP. Si querés sumar más, te contamos cuántos compara Turista VIP y te llevamos a los planes.',
            en: 'Tap **Add to comparison** on a listing: with your free account you compare accommodations side by side, with a smaller cap than Turista VIP. If you want to add more, we tell you how many Turista VIP can compare and take you to the plans.',
            pt: 'Toque em **Adicionar à comparação** em um anúncio: com sua conta grátis você compara acomodações lado a lado, com um limite menor que o do Turista VIP. Se quiser adicionar mais, mostramos quantas o Turista VIP pode comparar e levamos você aos planos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4966
    {
        id: '2026-12-06-open-receipt-from-email',
        publishedAt: '2026-12-12T18:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Abrí tu recibo desde el mail, sin iniciar sesión',
            en: 'Open your receipt from the email, without signing in',
            pt: 'Abra seu recibo pelo e-mail, sem fazer login'
        },
        body: {
            es: 'El botón **Ver recibo** del mail de pago ahora abre el PDF directo, sin pedirte que inicies sesión. El enlace sirve solo para ese recibo. Tus recibos siguen en **Mi suscripción**.',
            en: 'The **View receipt** button in the payment email now opens the PDF directly, without asking you to sign in. The link works only for that receipt. Your receipts are still in **My subscription**.',
            pt: 'O botão **Ver recibo** do e-mail de pagamento agora abre o PDF direto, sem pedir que você faça login. O link serve só para esse recibo. Seus recibos continuam em **Minha assinatura**.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4965
    {
        id: '2026-12-06-clearer-conversation-emails',
        publishedAt: '2026-12-12T17:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los avisos de mensajes ahora dicen quién te escribió y a qué hora',
            en: 'Message emails now say who wrote to you and when',
            pt: 'Os avisos de mensagem agora dizem quem escreveu para você e a que horas'
        },
        body: {
            es: 'Cuando recibís un mail por un mensaje nuevo, ahora nombra a quien escribió y muestra la hora de Argentina. Si pedís el enlace para volver a una consulta, el mail te lleva directo a la conversación.',
            en: 'When you get an email about a new message, it now names who wrote it and shows the time in Argentina. If you ask for the link to get back to an inquiry, the email takes you straight to the conversation.',
            pt: 'Quando você recebe um e-mail por uma mensagem nova, ele agora mostra quem escreveu e o horário da Argentina. Se você pedir o link para voltar a uma consulta, o e-mail leva você direto à conversa.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4973
    {
        id: '2026-12-07-export-your-calendar-as-ical',
        publishedAt: '2026-12-12T16:18:33Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Llevá tu calendario de Hospeda a Airbnb, Booking y Google',
            en: 'Take your Hospeda calendar to Airbnb, Booking and Google',
            pt: 'Leve seu calendário do Hospeda para o Airbnb, o Booking e o Google'
        },
        body: {
            es: 'En **Calendario** → **Conectar calendarios externos** → **Exportar tu calendario**, generá un link iCal y pegalo en Airbnb, Booking o Google Calendar. Los días que bloqueás en Hospeda aparecen ahí como no disponibles. Disponible desde el plan Profesional.',
            en: 'In **Calendar** → **Connect external calendars** → **Export your calendar**, generate an iCal link and paste it into Airbnb, Booking or Google Calendar. The days you block on Hospeda show up there as unavailable. Available from the Professional plan.',
            pt: 'Em **Calendário** → **Conectar calendários externos** → **Exportar seu calendário**, gere um link iCal e cole no Airbnb, no Booking ou no Google Agenda. Os dias que você bloqueia no Hospeda aparecem lá como indisponíveis. Disponível a partir do plano Profissional.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4978
    {
        id: '2026-12-07-provider-contact-attempts-total',
        publishedAt: '2026-12-12T15:18:33Z',
        highlight: false,
        roles: ['HOST'],
        section: 'provider',
        title: {
            es: 'Mirá cuántos anfitriones te contactaron desde el directorio',
            en: 'See how many hosts contacted you from the directory',
            pt: 'Veja quantos anfitriões entraram em contato com você pelo diretório'
        },
        body: {
            es: 'Si ofrecés servicios en el directorio de proveedores, en **Mi ficha de proveedor** hay una pestaña nueva, **Estadísticas**, con cuántas veces otros anfitriones tocaron tu teléfono, WhatsApp, sitio web o email desde el directorio. Solo lo ves vos, y si el mismo anfitrión toca varias veces en media hora, cuenta una.',
            en: 'If you offer services in the provider directory, **My provider listing** has a new tab, **Statistics**, with how many times other hosts tapped your phone, WhatsApp, website or email from the directory. Only you can see it, and if the same host taps several times within half an hour, it counts as one.',
            pt: 'Se você oferece serviços no diretório de fornecedores, em **Minha ficha de fornecedor** há uma nova aba, **Estatísticas**, com quantas vezes outros anfitriões tocaram no seu telefone, WhatsApp, site ou e-mail pelo diretório. Só você vê isso, e se o mesmo anfitrião tocar várias vezes em meia hora, conta como um.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4975
    {
        id: '2026-12-07-whatsapp-for-every-signed-in-traveller',
        publishedAt: '2026-12-12T14:18:33Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'WhatsApp del anfitrión para cualquier cuenta',
            en: "The host's WhatsApp for every account",
            pt: 'WhatsApp do anfitrião para qualquer conta'
        },
        body: {
            es: 'Con la sesión iniciada ya podés escribirle por WhatsApp al dueño de alojamientos, locales de comer y salir y experiencias. No hace falta el plan VIP.',
            en: 'When you are signed in you can now message the owner of accommodations, food & nightlife venues and experiences on WhatsApp. No VIP plan needed.',
            pt: 'Com a sessão iniciada, agora você pode mandar mensagem pelo WhatsApp ao dono de hospedagens, locais de comer e sair e experiências. Não precisa do plano VIP.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #5001
    {
        id: '2026-12-07-admin-subscription-refunds-screen',
        publishedAt: '2026-12-12T13:18:33Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Asentá desde la suscripción una devolución hecha por fuera',
            en: 'Record a refund made outside Hospeda from the subscription itself',
            pt: 'Registre pela própria assinatura uma devolução feita por fora'
        },
        body: {
            es: 'La ficha de cada suscripción, también la de un complemento, tiene una pantalla «Reembolsos» que lista sus pagos. Si devolviste uno desde el panel de Mercado Pago, lo asentás ahí mismo, sin esperar a la conciliación de la madrugada, y el barrido ya no abre una marca por ese pago.',
            en: 'Every subscription page, including an add-on subscription, has a «Refunds» screen that lists its payments. If you refunded one from the Mercado Pago panel, you record it right there without waiting for the overnight reconciliation, and the sweep no longer opens a mark for that payment.',
            pt: 'A ficha de cada assinatura, inclusive a de um complemento, tem uma tela «Devoluções» que lista os pagamentos. Se você devolveu um pelo painel do Mercado Pago, registra ali mesmo, sem esperar a conciliação da madrugada, e a varredura não abre mais uma marca para esse pagamento.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4996
    {
        id: '2026-12-07-venue-publish-from-editor-home',
        publishedAt: '2026-12-12T12:18:33Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Publicá tu local o experiencia desde la home del editor',
            en: 'Publish your venue or experience from the editor home',
            pt: 'Publique seu local ou experiência pela home do editor'
        },
        body: {
            es: 'Cuando tu ficha en borrador está completa, en la home del editor aparece un botón **Publicar** junto al indicador de completitud, donde dice «Tu ficha tiene todo lo necesario para publicarse». Si tu ficha fue dada de baja por falta de pago, el botón dice «Publicar de nuevo». Antes de publicar te pide confirmación.',
            en: 'When your draft listing is complete, the editor home shows a **Publish** button next to the completeness indicator, where it says «Your listing has everything it needs to be published». If your listing was taken down for lack of payment, the button says «Publish again». It asks you to confirm before publishing.',
            pt: 'Quando seu anúncio em rascunho está completo, a home do editor mostra um botão **Publicar** ao lado do indicador de completude, onde diz «Seu anúncio tem tudo o que precisa para ser publicado». Se seu anúncio foi retirado por falta de pagamento, o botão diz «Publicar novamente». Antes de publicar, ele pede confirmação.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4955
    {
        id: '2026-12-06-mcp-whoami-tool',
        publishedAt: '2026-12-12T11:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Tu asistente de IA ya sabe con qué cuenta está conectado',
            en: 'Your AI assistant now knows which account it is connected to',
            pt: 'Seu assistente de IA agora sabe a qual conta está conectado'
        },
        body: {
            es: 'Preguntale a tu asistente de IA conectado a Hospeda «¿con qué cuenta estoy?» y te responde tu nombre, si está en el sitio real o en el de pruebas, y en qué rubros tenés publicaciones. No muestra tu email ni otros datos personales.',
            en: 'Ask your AI assistant connected to Hospeda «which account am I on?» and it tells you your name, whether it is on the live site or the test site, and in which categories you have listings. It does not show your email or other personal data.',
            pt: 'Pergunte ao seu assistente de IA conectado ao Hospeda «em qual conta estou?» e ele responde seu nome, se está no site real ou no de testes, e em quais categorias você tem publicações. Ele não mostra seu e-mail nem outros dados pessoais.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4950
    {
        id: '2026-12-06-mcp-help-more-topics',
        publishedAt: '2026-12-12T10:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Respuestas de ayuda más completas en tu asistente de IA',
            en: 'More complete help answers in your AI assistant',
            pt: 'Respostas de ajuda mais completas no seu assistente de IA'
        },
        body: {
            es: 'Cuando le preguntás a tu asistente cómo publicar, ahora también te trae qué hace falta para hacerlo. La ayuda sobre fotos explica que podés ampliar el tope con un pack de fotos o cambiando de plan, y cada enlace a los planes dice de qué rubro es.',
            en: 'When you ask your assistant how to publish, it now also tells you what you need in order to do it. The help on photos explains that you can raise the limit with a photo pack or by changing your plan, and each link to the plans says which category it is for.',
            pt: 'Quando você pergunta ao seu assistente como publicar, agora ele também diz o que é preciso para isso. A ajuda sobre fotos explica que você pode ampliar o limite com um pacote de fotos ou mudando de plano, e cada link para os planos diz de qual categoria é.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4952, #4983
    {
        id: '2026-12-06-admin-confirm-revocation-refunds',
        publishedAt: '2026-12-12T09:18:33Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Las devoluciones de una revocación se resuelven desde su pantalla',
            en: 'Revocation refunds are resolved from their own screen',
            pt: 'As devoluções de uma revogação são resolvidas na própria tela'
        },
        body: {
            es: 'En la pantalla de revocación de una suscripción, cada devolución abierta de un pago con Mercado Pago ofrece «Confirmar y enviar». Las de pagos manuales no se confirman: se asientan con el formulario de asentar, y la pantalla lo explica. Las que Mercado Pago rechazó aparecen con el aviso del rechazo, aunque no haya quedado el motivo, y con el formulario para asentarlas. Al asentar o confirmar, la lista se actualiza sola.',
            en: "On a subscription's revocation screen, each open refund of a Mercado Pago payment offers «Confirm and send». Refunds of manual payments are not confirmed: they are settled with the settle form, and the screen explains it. Refunds that Mercado Pago rejected show the rejection notice, even if no reason was recorded, together with the form to settle them. When you settle or confirm, the list refreshes by itself.",
            pt: 'Na tela de revogação de uma assinatura, cada devolução aberta de um pagamento com Mercado Pago oferece «Confirmar e enviar». As de pagamentos manuais não são confirmadas: são liquidadas com o formulário de liquidação, e a tela explica isso. As que o Mercado Pago recusou aparecem com o aviso da recusa, mesmo sem motivo registrado, e com o formulário para liquidá-las. Ao liquidar ou confirmar, a lista se atualiza sozinha.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4281, #4286
    {
        id: '2026-11-11-plan-price-change-notice',
        publishedAt: '2026-12-12T08:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Te avisamos por mail antes de que cambie el precio de tu plan',
            en: 'We email you before your plan price changes',
            pt: 'Avisamos você por e-mail antes de o preço do seu plano mudar'
        },
        body: {
            es: 'Cuando el precio de tu plan va a cambiar, te avisamos por mail con anticipación: primero un aviso con el precio actual, el nuevo y la fecha desde la que rige, y después recordatorios a medida que se acerca esa fecha. Si pagás con tarjeta, Mercado Pago también te avisa del cambio de monto.',
            en: 'When your plan price is going to change, we email you well in advance: first a notice with the current price, the new one and the date it applies from, and then reminders as that date gets closer. If you pay by card, Mercado Pago also notifies you of the amount change.',
            pt: 'Quando o preço do seu plano vai mudar, avisamos você por e-mail com antecedência: primeiro um aviso com o preço atual, o novo e a data a partir da qual vale, e depois lembretes conforme essa data se aproxima. Se você paga com cartão, o Mercado Pago também avisa sobre a mudança de valor.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4657, #4649, #4663, #4674
    {
        id: '2026-11-21-account-area-redesign',
        publishedAt: '2026-12-12T07:18:33Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Mi cuenta estrena diseño en computadora y celular',
            en: 'My account has a new look on desktop and mobile',
            pt: 'Minha conta ganha novo visual no computador e no celular'
        },
        body: {
            es: 'Rediseñamos Mi cuenta: menú lateral y encabezado nuevos, tarjetas y avisos más claros, estados vacíos con una acción principal y una barra «Mi cuenta» fija en el celular. Todas las páginas (inicio, alojamientos, suscripción, consultas, favoritos, perfil y ayuda) comparten ahora el mismo estilo.',
            en: 'We redesigned My account: a new side menu and header, clearer cards and notices, empty states with one main action and a sticky «My account» bar on mobile. Every page (home, accommodations, subscription, inquiries, favorites, profile and help) now shares the same style.',
            pt: 'Redesenhamos a Minha conta: novo menu lateral e cabeçalho, cartões e avisos mais claros, estados vazios com uma ação principal e uma barra «Minha conta» fixa no celular. Todas as páginas (início, hospedagens, assinatura, consultas, favoritos, perfil e ajuda) agora compartilham o mesmo estilo.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4655, #4661, #4665
    {
        id: '2026-11-21-help-center-in-your-account',
        publishedAt: '2026-12-12T06:18:33Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Un centro de ayuda dentro de Mi cuenta',
            en: 'A help center inside My account',
            pt: 'Uma central de ajuda dentro da Minha conta'
        },
        body: {
            es: 'En Mi cuenta → Ayuda encontrás artículos paso a paso para publicar en Hospeda, con buscador e índice de cada artículo. Además, los botones «?» de Suscripción y Complementos te llevan directo al artículo que explica esa pantalla.',
            en: 'In My account → Help you will find step-by-step articles on publishing on Hospeda, with a search box and a table of contents for each article. The «?» buttons in Subscription and Add-ons also take you straight to the article that explains that screen.',
            pt: 'Em Minha conta → Ajuda você encontra artigos passo a passo para publicar no Hospeda, com busca e índice em cada artigo. Além disso, os botões «?» de Assinatura e Complementos levam direto ao artigo que explica essa tela.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4324
    {
        id: '2026-11-12-partner-installment-card',
        publishedAt: '2026-12-12T05:18:33Z',
        highlight: false,
        roles: ['SPONSOR'],
        section: 'partner',
        title: {
            es: 'Tu cuota a pagar, a la vista en tu panel de aliado',
            en: 'Your installment to pay, visible in your partner panel',
            pt: 'Sua parcela a pagar, à vista no seu painel de parceiro'
        },
        body: {
            es: 'Si pagás tu plan de aliado por transferencia, en Mi cuenta → Mi ficha de aliado ves una tarjeta «Tu cuota a pagar» con el plan, el monto (o el aviso de que el equipo te lo confirma), la fecha de vencimiento y cómo pagarla. También te avisamos por mail cuando se abre una cuota.',
            en: 'If you pay your partner plan by bank transfer, My account → My partner listing shows a «Your installment to pay» card with the plan, the amount (or a note that the team will confirm it), the due date and how to pay it. We also email you when an installment opens.',
            pt: 'Se você paga seu plano de parceiro por transferência, em Minha conta → Minha ficha de parceiro aparece um cartão «Sua parcela a pagar» com o plano, o valor (ou o aviso de que a equipe vai confirmá-lo), o vencimento e como pagá-la. Também avisamos por e-mail quando uma parcela é aberta.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4360, #4431, #4797, #4800, #4802, #4809, #4816
    {
        id: '2026-11-14-connect-your-ai-assistant-to-hospeda',
        publishedAt: '2026-12-01T13:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Manejá tus publicaciones desde Claude, ChatGPT o Gemini',
            en: 'Manage your listings from Claude, ChatGPT or Gemini',
            pt: 'Gerencie seus anúncios pelo Claude, ChatGPT ou Gemini'
        },
        body: {
            es: 'Conectá tu asistente de IA con tu cuenta de Hospeda y pedile en el chat que te muestre tus alojamientos, comercios y experiencias, que cambie la descripción, los horarios o los datos de contacto, que pause o reactive una ficha, que te lea las consultas de los huéspedes y que te dé las estadísticas. Para responder una consulta, el asistente te muestra el texto y lo manda recién cuando confirmás. Viene incluido sin costo extra en todos los planes. Los pasos para conectarlo y la lista de asistentes conectados están en Mi cuenta → Asistentes de IA, y desde ahí podés desconectar uno cuando quieras.',
            en: "Connect your AI assistant to your Hospeda account and ask it in the chat to show your accommodations, venues and experiences, change the description, hours or contact details, pause or resume a listing, read your guests' inquiries and give you your stats. To answer an inquiry, the assistant shows you the text and sends it only once you confirm. It is included at no extra cost in every plan. The steps to connect it and the list of connected assistants are in My account → AI assistants, where you can disconnect one at any time.",
            pt: 'Conecte seu assistente de IA à sua conta da Hospeda e peça no chat que mostre suas hospedagens, estabelecimentos e experiências, mude a descrição, os horários ou os dados de contato, pause ou reative um anúncio, leia as consultas dos hóspedes e mostre suas estatísticas. Para responder uma consulta, o assistente mostra o texto e só envia quando você confirma. Está incluído sem custo extra em todos os planos. Os passos para conectá-lo e a lista de assistentes conectados ficam em Minha conta → Assistentes de IA, onde você pode desconectar um quando quiser.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4865, #4875
    {
        id: '2026-11-28-receipt-direct-link-and-branded-pdf',
        publishedAt: '2026-12-01T12:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Tu recibo de pago se abre directo desde el mail',
            en: 'Your payment receipt opens straight from the email',
            pt: 'O seu recibo de pagamento abre direto pelo e-mail'
        },
        body: {
            es: 'El botón «Ver recibo» del mail «Recibimos tu pago» ahora abre el PDF del recibo directamente (te pide iniciar sesión si hace falta). Además, el recibo estrena un diseño con la identidad de Hospeda y todos los datos del pago.',
            en: 'The "View receipt" button in the "We received your payment" email now opens the receipt PDF directly (it asks you to sign in first if needed). The receipt also has a new Hospeda-branded design with all the payment details.',
            pt: 'O botão «Ver recibo» do e-mail «Recebemos o seu pagamento» agora abre o PDF do recibo diretamente (pede para você entrar na conta, se for preciso). Além disso, o recibo ganhou um novo design com a identidade da Hospeda e todos os dados do pagamento.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4867
    {
        id: '2026-11-28-listing-qr-own-page-sticker',
        publishedAt: '2026-12-01T11:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El código QR de tu ficha tiene su propia página y un calco listo para imprimir',
            en: 'Your listing QR code has its own page and a print-ready sticker',
            pt: 'O código QR do seu anúncio tem página própria e um adesivo pronto para imprimir'
        },
        body: {
            es: 'Abrí el menú «⋯» de tu ficha publicada y elegí «Código QR». Ahí ves el código y descargás una hoja A4 con un calco de Hospeda, con el nombre de tu lugar, para recortar y pegar en la puerta o el mostrador. Cuando publicás una ficha por primera vez, te avisamos que ya lo tenés.',
            en: "Open the «⋯» menu on your published listing and choose «QR code». There you see the code and download an A4 sheet with a Hospeda sticker showing your place's name, ready to cut out and stick on the door or counter. When you publish a listing for the first time, we let you know it is ready.",
            pt: 'Abra o menu «⋯» do seu anúncio publicado e escolha «Código QR». Lá você vê o código e baixa uma folha A4 com um adesivo da Hospeda com o nome do seu lugar, para recortar e colar na porta ou no balcão. Quando você publica um anúncio pela primeira vez, avisamos que ele já está pronto.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4817
    {
        id: '2026-11-26-reply-to-reviews',
        publishedAt: '2026-12-01T10:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ahora podés responder las reseñas de tu alojamiento',
            en: "You can now reply to your accommodation's reviews",
            pt: 'Agora você pode responder às avaliações da sua hospedagem'
        },
        body: {
            es: 'En **Mi cuenta > Reseñas recibidas** ves las reseñas de tus alojamientos y respondés a cada huésped. Podés editar o eliminar tu respuesta, volver a responder y filtrar las reseñas **Sin responder**. Tu respuesta se muestra en la ficha pública. Responder está incluido en los planes de alojamiento que lo ofrecen.',
            en: "In **My account > Received reviews** you see your accommodations' reviews and reply to each guest. You can edit or delete your reply, reply again, and filter to see only the **Unanswered** reviews. Your reply is shown on the public listing. Replying is included in the accommodation plans that offer it.",
            pt: 'Em **Minha conta > Avaliações recebidas** você vê as avaliações das suas hospedagens e responde a cada hóspede. Você pode editar ou excluir sua resposta, responder de novo e filtrar as avaliações **Sem resposta**. Sua resposta aparece na página pública. Responder está incluído nos planos de hospedagem que oferecem esse recurso.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4845, #4843, #4837
    {
        id: '2026-11-27-price-alert-target-price',
        publishedAt: '2026-12-01T09:06:04Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Elegí cuándo te avisamos si baja un precio',
            en: 'Choose when we tell you a price drops',
            pt: 'Escolha quando avisamos que um preço baixou'
        },
        body: {
            es: 'Al crear una alerta de precio podés poner un porcentaje de baja o directamente el precio que querés pagar, y ves al instante a qué precio te vamos a avisar. La alerta activa muestra ese umbral. Además, el aviso para guardar favoritos sin cuenta ahora se lee mejor en el celular.',
            en: 'When you create a price alert you can set a percentage drop or simply the price you want to pay, and you instantly see the price at which we will notify you. The active alert shows that threshold. Also, the notice about saving favorites without an account is now easier to read on your phone.',
            pt: 'Ao criar um alerta de preço, você pode definir uma porcentagem de queda ou diretamente o preço que quer pagar, e vê na hora a que preço vamos avisar. O alerta ativo mostra esse limite. Além disso, o aviso para salvar favoritos sem conta agora se lê melhor no celular.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4834
    {
        id: '2026-11-27-host-dashboard-plan-card',
        publishedAt: '2026-12-01T08:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tu tablero muestra tu plan y cuándo es tu próximo cobro',
            en: 'Your dashboard now shows your plan and your next charge',
            pt: 'Seu painel agora mostra seu plano e sua próxima cobrança'
        },
        body: {
            es: 'En el tablero de **Mi cuenta** hay una tarjeta **Plan** junto a tus propiedades y mensajes. Te muestra el plan que tenés y el próximo paso, como «Tu próximo cobro es en 4 días», con un link a **Mi suscripción**.',
            en: 'The **My account** dashboard has a **Plan** card next to your properties and messages. It shows your current plan and the next step, such as «Your next charge is in 4 days», with a link to **My subscription**.',
            pt: 'O painel de **Minha conta** tem um cartão **Plano** ao lado das suas propriedades e mensagens. Ele mostra o seu plano atual e o próximo passo, como «Sua próxima cobrança é em 4 dias», com um link para **Minha assinatura**.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4830
    {
        id: '2026-11-27-listing-translations-one-model',
        publishedAt: '2026-12-01T07:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Las traducciones de tu ficha se hacen solas y podés corregirlas',
            en: 'Your listing translations are now automatic, and you can correct them',
            pt: 'As traduções do seu anúncio agora são automáticas, e você pode corrigi-las'
        },
        body: {
            es: 'Cuando guardás un texto en español, lo traducimos al inglés y al portugués. Si corregís una traducción en la sección **Traducciones**, queda como tuya y no se pisa; si después cambiás el español, te avisamos que puede estar desactualizada y podés volver a generarla con **Traducir con IA**. Funciona igual en alojamientos, comercios y experiencias.',
            en: 'When you save a text in Spanish, we translate it into English and Portuguese. If you correct a translation in the **Translations** section, it stays yours and is never overwritten; if you later change the Spanish, we warn you it may be outdated and you can regenerate it with **Translate with AI**. It works the same for accommodations, venues and experiences.',
            pt: 'Quando você salva um texto em espanhol, nós o traduzimos para o inglês e o português. Se você corrigir uma tradução na seção **Traduções**, ela fica sua e nunca é sobrescrita; se depois você mudar o espanhol, avisamos que pode estar desatualizada e você pode gerá-la de novo com **Traduzir com IA**. Funciona igual para hospedagens, estabelecimentos e experiências.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4826
    {
        id: '2026-11-26-listing-detail-actions-and-compare',
        publishedAt: '2026-12-01T06:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La ficha tiene acciones más claras y modo comparar',
            en: 'Listings have clearer actions and a compare mode',
            pt: 'A ficha tem ações mais claras e modo comparar'
        },
        body: {
            es: 'En el celular, la barra de acciones muestra el nombre bajo cada ícono, y la tarjeta de precio tiene un botón según el canal (Llamar, Escribir un email o Pedir precio). Las funciones VIP se marcan antes de tocarlas, podés comparar con casillas y el chat de IA muestra tu cupo mensual.',
            en: 'On mobile, the action bar shows a label under each icon, and the price card has a button that matches the channel (Call, Write an email or Ask for price). VIP features are marked before you tap them, you can compare using checkboxes and the AI chat shows your monthly quota.',
            pt: 'No celular, a barra de ações mostra o nome sob cada ícone, e o cartão de preço tem um botão conforme o canal (Ligar, Escrever um e-mail ou Pedir preço). Os recursos VIP são marcados antes de você tocar neles, você pode comparar com caixas de seleção e o chat de IA mostra sua cota mensal.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4799
    {
        id: '2026-11-26-venue-experience-minimal-create-step',
        publishedAt: '2026-12-01T05:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Creá tu comercio o experiencia con solo cuatro datos',
            en: 'Create your venue or experience with just four details',
            pt: 'Crie seu comércio ou experiência com apenas quatro dados'
        },
        body: {
            es: 'El alta de un comercio o una experiencia ahora pide solo nombre, categoría, resumen y destino. Se crea un borrador y se abre el editor, que te avisa qué falta para publicar, por ejemplo la descripción.',
            en: 'Creating a venue or an experience now asks only for a name, category, summary and destination. A draft is created and the editor opens, telling you what is still missing to publish, such as the description.',
            pt: 'O cadastro de um comércio ou de uma experiência agora pede apenas nome, categoria, resumo e destino. Um rascunho é criado e o editor abre, avisando o que falta para publicar, como a descrição.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4714, #4715, #4718, #4720, #4735, #4737, #4739, #4747, #4754, #4755, #4758, #4759, #4766, #4781, #4784
    {
        id: '2026-11-23-listing-pages-easier-to-browse',
        publishedAt: '2026-12-01T04:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas de alojamientos, experiencias y comer y salir son más fáciles de recorrer',
            en: 'Accommodation, experience and food and nightlife pages are easier to browse',
            pt: 'As páginas de hospedagens, experiências e comer e sair ficaram mais fáceis de explorar'
        },
        body: {
            es: 'Las pestañas de sección quedan fijas al bajar, las comodidades y la descripción larga se resumen con «Ver todas» y «Leer más», y cada alojamiento muestra a su anfitrión y sus reseñas destacadas. Las fotos se abren al instante en pantalla completa, sobre un fondo más oscuro. Además, las tres fichas siguen ahora el mismo orden y el mismo encabezado: el contacto aparece en un solo bloque con los logos de cada red, los locales muestran su mapa y su agenda junto a la carta en «Lo que ofrece», y las experiencias muestran el punto de encuentro en el mapa. En el celular, una barra fija abajo junta Consultar, WhatsApp, Llamar, Favorito, Compartir y Comparar.',
            en: 'Section tabs stay fixed as you scroll, amenities and long descriptions are summarized with «See all» and «Read more», and each accommodation shows its host and featured reviews. Photos open instantly in full screen, over a darker background. The three pages now also follow the same order and the same header: contact details sit in a single block with the logo of each network, venues show their map and their schedule next to the menu under «What they offer», and experiences show the meeting point on the map. On mobile, a bar fixed at the bottom gathers Ask, WhatsApp, Call, Favorite, Share and Compare.',
            pt: 'As abas de seção ficam fixas ao rolar, as comodidades e a descrição longa são resumidas com «Ver todas» e «Ler mais», e cada hospedagem mostra seu anfitrião e suas avaliações em destaque. As fotos abrem na hora em tela cheia, sobre um fundo mais escuro. Além disso, as três páginas agora seguem a mesma ordem e o mesmo cabeçalho: o contato fica em um único bloco com o logo de cada rede, os estabelecimentos mostram seu mapa e sua agenda junto ao cardápio em «O que oferece», e as experiências mostram o ponto de encontro no mapa. No celular, uma barra fixa embaixo reúne Consultar, WhatsApp, Ligar, Favorito, Compartilhar e Comparar.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4732
    {
        id: '2026-11-23-unpublish-without-plan',
        publishedAt: '2026-12-01T03:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Podés despublicar o pausar tu ficha aunque no tengas un plan activo',
            en: 'You can unpublish or pause your listing even without an active plan',
            pt: 'Você pode despublicar ou pausar seu anúncio mesmo sem um plano ativo'
        },
        body: {
            es: 'Si no tenés un plan activo, ahora podés despublicar o pausar una ficha. En alojamientos, desde «Más acciones → Despublicar»; en comercios y experiencias, a través del asistente de IA. Para volver a publicarla sigue haciendo falta un plan.',
            en: 'If you have no active plan, you can now unpublish or pause a listing. For accommodations, use "More actions → Unpublish"; for venues and experiences, use the AI assistant. Publishing it again still requires a plan.',
            pt: 'Se você não tem um plano ativo, agora pode despublicar ou pausar um anúncio. Em hospedagens, use «Mais ações → Despublicar»; em estabelecimentos e experiências, use o assistente de IA. Para publicá-lo novamente ainda é necessário um plano.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4713
    {
        id: '2026-11-23-faster-mobile-home',
        publishedAt: '2026-12-01T02:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La página de inicio carga más rápido en el celular',
            en: 'The home page loads faster on mobile',
            pt: 'A página inicial carrega mais rápido no celular'
        },
        body: {
            es: 'La portada muestra su contenido antes y la imagen principal aparece en menos de la mitad del tiempo. Además, mejoramos el contraste y las etiquetas de varios botones para que el sitio sea más fácil de usar con lectores de pantalla.',
            en: 'The home page shows its content sooner and the main image appears in less than half the time. We also improved the contrast and labels of several buttons so the site is easier to use with screen readers.',
            pt: 'A página inicial mostra seu conteúdo antes e a imagem principal aparece em menos da metade do tempo. Também melhoramos o contraste e os rótulos de vários botões para que o site seja mais fácil de usar com leitores de tela.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4414
    {
        id: '2026-11-16-owners-can-downgrade-their-plan',
        publishedAt: '2026-12-01T01:06:04Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Ya podés bajar de plan sin que te lo rechacen',
            en: 'You can now move to a lower plan without being turned down',
            pt: 'Agora você pode passar para um plano menor sem ser recusado'
        },
        body: {
            es: 'Si pagás con tarjeta, podés pedir un plan más chico desde Mi suscripción. El cambio queda programado para tu próxima fecha de cobro, el próximo cobro ya sale al precio nuevo y mientras tanto conservás todo lo de tu plan actual.',
            en: 'If you pay by card, you can ask for a smaller plan from My subscription. The change is scheduled for your next charge date, the next charge already comes at the new price, and until then you keep everything in your current plan.',
            pt: 'Se você paga com cartão, pode pedir um plano menor em Minha assinatura. A mudança fica programada para a sua próxima data de cobrança, a próxima cobrança já sai com o preço novo e, até lá, você mantém tudo o que o seu plano atual oferece.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4618, #4636
    {
        id: '2026-11-20-buy-one-time-highlights-in-store',
        publishedAt: '2026-12-01T00:06:04Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ya podés comprar destaques de pago único en la tienda',
            en: 'You can now buy one-time highlights in the store',
            pt: 'Agora você pode comprar destaques de pagamento único na loja'
        },
        body: {
            es: 'En **Comprar complementos** elegís un impulso de visibilidad de 7 o 30 días y la ficha que querés destacar, y pagás una sola vez en Mercado Pago, sin cargar la tarjeta en Hospeda. Si la ficha no está publicada, te avisamos antes de pagar.',
            en: 'In **Buy add-ons** you pick a 7- or 30-day visibility boost and the listing you want to highlight, and pay once on Mercado Pago, without entering your card on Hospeda. If the listing is not published, we tell you before you pay.',
            pt: 'Em **Comprar complementos** você escolhe um impulso de visibilidade de 7 ou 30 dias e o anúncio que quer destacar, e paga uma só vez no Mercado Pago, sem informar o cartão no Hospeda. Se o anúncio não estiver publicado, avisamos antes de pagar.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4594, #4543, #4550, #4607, #4609
    {
        id: '2026-11-19-venue-pro-premium-promotions',
        publishedAt: '2026-11-30T23:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Con el plan Profesional o Premium ya podés cargar promociones',
            en: 'With the Professional or Premium plan you can now add promotions',
            pt: 'Com o plano Profissional ou Premium você já pode cadastrar promoções'
        },
        body: {
            es: 'En el editor de tu local, «Promociones» te deja crear, pausar y reactivar descuentos y ofertas: hasta 5 activas a la vez con Profesional, sin tope con Premium. Las pausadas no cuentan para el tope. Si tu plan no las incluye, la sección te dice desde qué plan están disponibles y te lleva a comparar planes.',
            en: 'In your venue editor, «Promotions» lets you create, pause and reactivate discounts and offers: up to 5 active at a time with Professional, no limit with Premium. Paused ones do not count toward the limit. If your plan does not include them, the section tells you which plan unlocks them and takes you to compare plans.',
            pt: 'No editor do seu local, «Promoções» permite criar, pausar e reativar descontos e ofertas: até 5 ativas ao mesmo tempo com Profissional, sem limite com Premium. As pausadas não contam para o limite. Se o seu plano não as inclui, a seção mostra a partir de qual plano estão disponíveis e leva você a comparar planos.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4541, #4608
    {
        id: '2026-11-19-venue-promotion-happy-hour',
        publishedAt: '2026-11-30T22:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tus promos pueden valer solo en ciertos días y horas',
            en: 'Your promotions can run only on certain days and hours',
            pt: 'Suas promoções podem valer só em certos dias e horários'
        },
        body: {
            es: 'Al cargar una promoción podés activar una franja semanal, por ejemplo jueves de 22 a 01, aunque pase la medianoche. La ficha muestra el horario y, mientras la franja está vigente, tanto la ficha como la tarjeta de tu local en el listado dicen «Ahora».',
            en: 'When you add a promotion you can turn on a weekly window, for example Thursday from 22 to 01, even past midnight. Your page shows the schedule and, while the window is on, both your page and your venue card in the listing say "Now".',
            pt: 'Ao cadastrar uma promoção você pode ativar uma faixa semanal, por exemplo quinta das 22 à 01, mesmo depois da meia-noite. A página mostra o horário e, enquanto a faixa está vigente, tanto a página quanto o cartão do seu local na listagem dizem «Agora».'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4528
    {
        id: '2026-11-19-venue-event-ticket-link',
        publishedAt: '2026-11-30T21:06:04Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tus eventos ya pueden tener un botón «Comprar entrada»',
            en: 'Your events can now have a «Buy tickets» button',
            pt: 'Seus eventos agora podem ter um botão «Comprar ingresso»'
        },
        body: {
            es: 'En **Mi comercio → Eventos** podés pegar el link de la ticketera donde ya vendés las entradas (Passline, Venti o tu web). En la ficha, ese evento muestra el botón «Comprar entrada», que abre la venta en una pestaña nueva.',
            en: 'In **My business → Events** you can paste the link to the ticketing site where you already sell tickets (Passline, Venti or your own website). On your listing, that event shows a «Buy tickets» button that opens the sale in a new tab.',
            pt: 'Em **Meu comércio → Eventos** você pode colar o link da plataforma onde já vende os ingressos (Passline, Venti ou seu site). Na ficha, esse evento mostra o botão «Comprar ingresso», que abre a venda em uma nova aba.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4457
    {
        id: '2026-11-17-ai-search-keeps-every-filter',
        publishedAt: '2026-11-30T20:06:04Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'La búsqueda con IA respeta todos los filtros que pedís',
            en: 'AI search keeps every filter you ask for',
            pt: 'A busca com IA respeita todos os filtros que você pede'
        },
        body: {
            es: 'Cuando le pedís a la búsqueda con IA algo como «cabaña para 4 con pileta en Colón», ahora aplica siempre el destino, el tipo, la cantidad de huéspedes y los servicios que nombraste. Antes, a veces se perdía alguno sin avisar.',
            en: 'When you ask AI search for something like "a cabin for 4 with a pool in Colón", it now always applies the destination, type, number of guests and amenities you named. Before, one of them could sometimes be dropped without notice.',
            pt: 'Quando você pede à busca com IA algo como «cabana para 4 com piscina em Colón», agora ela sempre aplica o destino, o tipo, a quantidade de hóspedes e os serviços que você mencionou. Antes, às vezes algum se perdia sem aviso.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #4308, #4329
    {
        id: '2026-11-12-gallery-lightbox-captions',
        publishedAt: '2026-11-13T05:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fotos de cada alojamiento muestran su epígrafe y su descripción',
            en: "Each stay's photos show their caption and description",
            pt: 'As fotos de cada hospedagem mostram sua legenda e sua descrição'
        },
        body: {
            es: 'Al abrir la galería de un alojamiento, debajo de cada foto ves el título, la descripción que escribió el anfitrión y, si corresponde, quién la sacó. En el celular, las descripciones largas se recortan con un «Ver más».',
            en: 'When you open a stay\'s gallery, under each photo you see its title, the description the host wrote and, where it applies, who took it. On your phone, long descriptions are trimmed with a "See more".',
            pt: 'Ao abrir a galeria de uma hospedagem, embaixo de cada foto você vê o título, a descrição que o anfitrião escreveu e, quando for o caso, quem a tirou. No celular, as descrições longas são cortadas com um «Ver mais».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4306, #4327
    {
        id: '2026-11-12-ai-faq-draft',
        publishedAt: '2026-11-13T04:26:56Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'La IA te sugiere la respuesta de tus preguntas frecuentes',
            en: 'AI suggests answers for your FAQs',
            pt: 'A IA sugere a resposta das suas perguntas frequentes'
        },
        body: {
            es: 'Cuando pasás a pregunta frecuente algo que te preguntaron en **Preguntas a la IA**, el formulario tiene un botón nuevo: **Sugerir respuesta con IA**. Arma un borrador con los datos de tu ficha, en el idioma de la pregunta, para que lo revises y lo guardes vos. Si tu ficha todavía no tiene ese dato, te avisa en lugar de inventar: completalo y volvé a pedirlo. Está incluido en tu plan, con un tope mensual de sugerencias.',
            en: 'When you turn something visitors asked in **AI questions** into a FAQ, the form has a new button: **Suggest an answer with AI**. It drafts an answer from your listing details, in the language of the question, for you to review and save. If your listing does not have that information yet, it tells you instead of making it up: add it and ask again. It is included in your plan, with a monthly limit of suggestions.',
            pt: 'Quando você transforma em pergunta frequente algo que perguntaram em **Perguntas à IA**, o formulário tem um botão novo: **Sugerir resposta com IA**. Ele monta um rascunho com os dados da sua página, no idioma da pergunta, para você revisar e salvar. Se a sua página ainda não tem essa informação, ele avisa em vez de inventar: complete e peça de novo. Está incluído no seu plano, com um limite mensal de sugestões.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4321
    {
        id: '2026-11-12-listing-chat-knows-deposit-languages-events',
        publishedAt: '2026-11-13T03:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El chat de cada alojamiento sabe de seña, idiomas y eventos',
            en: "Each stay's chat knows about deposits, languages and events",
            pt: 'O chat de cada hospedagem sabe sobre sinal, idiomas e eventos'
        },
        body: {
            es: 'Si le preguntás al chat con IA de un alojamiento si piden seña, en qué idiomas te atienden o si podés hacer un cumpleaños, te responde con lo que cargó el anfitrión: el porcentaje de la seña, los idiomas y las condiciones del evento, notas incluidas.',
            en: "If you ask a stay's AI chat whether they take a deposit, which languages they speak or whether you can throw a birthday party, it answers with what the host filled in: the deposit percentage, the languages and the event conditions, notes included.",
            pt: 'Se você perguntar ao chat com IA de uma hospedagem se pedem sinal, em quais idiomas atendem ou se dá para fazer um aniversário, ele responde com o que o anfitrião preencheu: a porcentagem do sinal, os idiomas e as condições do evento, com as observações.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4322
    {
        id: '2026-11-12-amenities-editor-by-category',
        publishedAt: '2026-11-13T02:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Elegir servicios y comodidades ahora es más simple',
            en: 'Picking services and amenities is now simpler',
            pt: 'Escolher serviços e comodidades agora é mais simples'
        },
        body: {
            es: 'En **Servicios y comodidades** el catálogo se recorre por categorías, cada una con cuántas elegiste, y el buscador encuentra en todo el catálogo. Los detalles de cada ítem (privado o compartido, temporada, cargo extra) se editan en una ventana aparte, y las **Políticas** tienen ahora su propia página en el editor.',
            en: "In **Services and amenities** you browse the catalog by category, each showing how many you picked, and the search box looks through the whole catalog. Each item's details (private or shared, season, extra charge) are edited in a separate window, and **Policies** now have their own page in the editor.",
            pt: 'Em **Serviços e comodidades** o catálogo é percorrido por categorias, cada uma mostrando quantas você escolheu, e a busca procura no catálogo inteiro. Os detalhes de cada item (privado ou compartilhado, temporada, custo extra) são editados em uma janela à parte, e as **Políticas** agora têm sua própria página no editor.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4312
    {
        id: '2026-11-12-policies-deposit-languages-event-details',
        publishedAt: '2026-11-13T01:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Contá si pedís seña, en qué idiomas atendés y cómo son los eventos',
            en: 'Say whether you take a deposit, which languages you speak and how events work',
            pt: 'Informe se você pede sinal, em quais idiomas atende e como funcionam os eventos'
        },
        body: {
            es: 'En **Políticas** podés indicar si pedís seña para reservar, con su porcentaje y una nota, y los idiomas en que atendés. Si permitís eventos privados, sumá la cantidad máxima de invitados, el horario límite, si se puede poner música y si tiene costo extra. Todo aparece en las normas de tu ficha.',
            en: "Under **Policies** you can say whether you take a deposit to book, with its percentage and a note, and which languages you speak. If you allow private events, add the maximum number of guests, the end time, whether music is allowed and whether there is an extra charge. All of it shows in your listing's house rules.",
            pt: 'Em **Políticas** você pode indicar se pede sinal para reservar, com a porcentagem e uma observação, e os idiomas em que atende. Se você permite eventos privados, acrescente o número máximo de convidados, o horário limite, se pode ter música e se há custo extra. Tudo aparece nas regras da sua página.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4312
    {
        id: '2026-11-12-capacity-max-nights-and-clearable-fields',
        publishedAt: '2026-11-13T00:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Estadía mínima y máxima, una al lado de la otra',
            en: 'Minimum and maximum stay, side by side',
            pt: 'Estadia mínima e máxima, lado a lado'
        },
        body: {
            es: 'En **Capacidad y precio** la estadía máxima quedó junto a la mínima. Además, ahora podés vaciar la estadía mínima y partes de la dirección, como el piso, el departamento o el número, y el cambio se guarda.',
            en: 'In **Capacity and price** the maximum stay now sits next to the minimum. You can also clear the minimum stay and parts of the address, such as floor, apartment or number, and the change is saved.',
            pt: 'Em **Capacidade e preço** a estadia máxima ficou ao lado da mínima. Além disso, agora você pode apagar a estadia mínima e partes do endereço, como andar, apartamento ou número, e a mudança é salva.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4311
    {
        id: '2026-11-12-reorder-photos-by-dragging',
        publishedAt: '2026-11-12T23:26:56Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ordená tus fotos arrastrándolas',
            en: 'Reorder your photos by dragging them',
            pt: 'Organize suas fotos arrastando-as'
        },
        body: {
            es: 'En **Fotos** podés agarrar una foto y soltarla donde quieras, y el orden se guarda solo. Los botones para subir y bajar siguen estando. Y cuando cambiás la portada, la galería muestra el mismo orden que queda guardado.',
            en: 'In **Photos** you can grab a photo and drop it wherever you want, and the order saves itself. The up and down buttons are still there. And when you change the cover, the gallery shows the same order that gets saved.',
            pt: 'Em **Fotos** você pode pegar uma foto e soltá-la onde quiser, e a ordem é salva sozinha. Os botões de subir e descer continuam lá. E quando você troca a capa, a galeria mostra a mesma ordem que fica salva.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4309
    {
        id: '2026-11-12-account-menu-collapsible-groups',
        publishedAt: '2026-11-12T22:26:56Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El menú de tu cuenta se pliega por secciones',
            en: 'Your account menu now collapses by section',
            pt: 'O menu da sua conta se recolhe por seções'
        },
        body: {
            es: 'En **Mi cuenta** cada grupo del menú se abre y se cierra, y la próxima vez lo encontrás como lo dejaste. El área de turista quedó al final y empieza cerrada, así tenés a mano lo que más usás.',
            en: 'In **My account** each menu group opens and closes, and next time you find it the way you left it. The traveller area moved to the bottom and starts closed, so what you use most stays at hand.',
            pt: 'Em **Minha conta** cada grupo do menu abre e fecha, e na próxima vez você o encontra como deixou. A área de turista ficou no final e começa fechada, para deixar à mão o que você mais usa.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4279, #4283
    {
        id: '2026-11-11-external-reputation-on-listings',
        publishedAt: '2026-11-12T03:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las fichas de alojamiento muestran sus reseñas de Google',
            en: 'Stay pages show their Google reviews',
            pt: 'As páginas de hospedagem mostram suas avaliações do Google'
        },
        body: {
            es: 'En la ficha de un alojamiento ves su calificación en Google y algunas reseñas tal como las escribieron los huéspedes, en su idioma original, con un link para leer todas. Si el alojamiento también está en otras plataformas, como Airbnb, aparece el acceso directo.',
            en: "On a stay's page you see its Google rating and a few reviews exactly as guests wrote them, in their original language, with a link to read them all. If the stay is also on other platforms, such as Airbnb, a direct link shows up too.",
            pt: 'Na página de uma hospedagem você vê a nota no Google e algumas avaliações exatamente como os hóspedes escreveram, no idioma original, com um link para ler todas. Se a hospedagem também estiver em outras plataformas, como o Airbnb, aparece o link direto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4284
    {
        id: '2026-11-11-external-reputation-auto-enable',
        publishedAt: '2026-11-12T02:47:08Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tus reseñas de Google se publican solas en cuanto cargan',
            en: 'Your Google reviews go live on their own as soon as they load',
            pt: 'Suas avaliações do Google são publicadas sozinhas assim que carregam'
        },
        body: {
            es: 'Cuando agregás tu ficha de Google en **Reputación externa** y trae calificación o reseñas, la sección se activa sola en tu página pública. Si la apagás o la prendés a mano, respetamos tu elección y no la volvemos a tocar.',
            en: 'When you add your Google listing under **External reputation** and it brings a rating or reviews, the section turns on by itself on your public page. If you switch it off or on yourself, we respect your choice and never touch it again.',
            pt: 'Quando você adiciona sua página do Google em **Reputação externa** e ela traz nota ou avaliações, a seção é ativada sozinha na sua página pública. Se você desligar ou ligar manualmente, respeitamos sua escolha e não mexemos mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4287
    {
        id: '2026-11-11-account-emails-plain-text',
        publishedAt: '2026-11-12T01:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los mails de tu cuenta llegan mejor a tu bandeja',
            en: 'Your account emails reach your inbox more reliably',
            pt: 'Os e-mails da sua conta chegam melhor à sua caixa de entrada'
        },
        body: {
            es: 'Los mails para restablecer la contraseña, verificar tu cuenta y avisarte de mensajes nuevos ahora incluyen también una versión en texto. Así es menos probable que terminen en spam, y se leen bien en cualquier programa de correo.',
            en: 'Emails to reset your password, verify your account and tell you about new messages now also include a plain-text version. That makes them less likely to land in spam, and they read well in any email app.',
            pt: 'Os e-mails para redefinir a senha, verificar sua conta e avisar sobre novas mensagens agora incluem também uma versão em texto. Assim é menos provável que caiam no spam, e eles ficam legíveis em qualquer programa de e-mail.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4288
    {
        id: '2026-11-11-listing-only-priced-filter',
        publishedAt: '2026-11-12T00:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El filtro de alojamientos con precio definido ya funciona',
            en: 'The filter for stays with a set price now works',
            pt: 'O filtro de hospedagens com preço definido agora funciona'
        },
        body: {
            es: 'Si destildás «Incluir sin precio» en el listado de alojamientos, ves solo los que tienen precio publicado, en lugar de una lista vacía. Lo mismo con «Incluir sin calificación».',
            en: 'Untick "Include without price" on the stays listing and you see only the ones with a published price, instead of an empty list. The same goes for "Include without rating".',
            pt: 'Se você desmarcar «Incluir sem preço» na lista de hospedagens, vê só as que têm preço publicado, em vez de uma lista vazia. O mesmo vale para «Incluir sem avaliação».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4282
    {
        id: '2026-11-11-listing-chat-honest-answers',
        publishedAt: '2026-11-11T23:47:08Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El asistente de cada ficha responde en tu idioma y no inventa',
            en: 'Each listing assistant answers in your language and never makes things up',
            pt: 'O assistente de cada página responde no seu idioma e não inventa'
        },
        body: {
            es: 'Si preguntás en portugués o en inglés, la respuesta llega entera en ese idioma. Cuando la ficha no informa algo, como si se aceptan mascotas, el asistente te lo dice en lugar de suponerlo, y si tu grupo supera la capacidad te dice cuántos entran.',
            en: 'Ask in Portuguese or English and the whole answer comes back in that language. When the listing does not say something, such as whether pets are allowed, the assistant tells you so instead of guessing, and if your group is too big it tells you how many people fit.',
            pt: 'Se você perguntar em português ou em inglês, a resposta vem inteira nesse idioma. Quando a página não informa algo, como se aceitam animais de estimação, o assistente avisa em vez de supor, e se o seu grupo passar da capacidade ele diz quantas pessoas cabem.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4263, #4270, #4274
    {
        id: '2026-11-10-venue-min-age-scope',
        publishedAt: '2026-11-11T22:47:08Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Indicá desde cuándo rige la edad mínima de tu local',
            en: "Say when your venue's minimum age applies",
            pt: 'Informe quando vale a idade mínima do seu local'
        },
        body: {
            es: 'En **Info para salir** ahora elegís si la edad mínima rige **todo el día**, **desde una hora** (por ejemplo, desde la medianoche) o **solo en un sector o actividad**, como la pista o el show. Tu ficha lo muestra junto a la edad mínima y el aviso legal, para que las familias sepan cuándo pueden ir.',
            en: 'In **Night out info** you now choose whether the minimum age applies **all day**, **from a given time** (for example, from midnight) or **only in one area or activity**, such as the dance floor or the show. Your listing shows it next to the minimum age and the legal notice, so families know when they can come.',
            pt: 'Em **Info para sair** agora você escolhe se a idade mínima vale **o dia todo**, **a partir de um horário** (por exemplo, a partir da meia-noite) ou **só em um setor ou atividade**, como a pista ou o show. Sua página mostra isso junto da idade mínima e do aviso legal, para que as famílias saibam quando podem ir.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4266, #4269, #4294
    {
        id: '2026-11-10-ai-questions-tab',
        publishedAt: '2026-11-11T21:47:08Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Mirá qué le preguntan los turistas al asistente de tu ficha',
            en: 'See what travellers ask your listing assistant',
            pt: 'Veja o que os turistas perguntam ao assistente da sua página'
        },
        body: {
            es: 'En el editor de tu ficha hay una pestaña nueva, **Preguntas a la IA**, con lo que los visitantes le preguntaron al asistente, sin datos de quién preguntó. Arriba aparecen las que **quedaron sin responder** porque el dato no estaba en tu ficha, con un botón para **agregarlas como pregunta frecuente** en un clic. Además, si en la semana quedó alguna sin responder, te llega un **resumen por mail** (lo podés desactivar desde Preferencias). Las que ya viste las podés marcar con **Ya lo vi** para que no te tapen las nuevas (se pueden recuperar con **Deshacer**), con **Ver más** llegás a las más viejas, y si el asistente había respondido, la pregunta frecuente se abre **con su respuesta ya cargada** para que solo la revises.',
            en: "Your listing editor has a new **AI questions** tab with what visitors asked the assistant, without any data about who asked. At the top you see the ones that **went unanswered** because the information was not on your listing, with a button to **add them as a FAQ** in one click. And if any went unanswered during the week, you get an **email summary** (you can turn it off in Preferences). Mark the ones you have already seen with **I've seen this** so they do not bury the new ones (bring them back with **Undo**), use **View more** to reach older ones, and when the assistant had answered, the FAQ opens **with its answer already filled in** so you only need to review it.",
            pt: 'O editor da sua página tem uma nova aba, **Perguntas à IA**, com o que os visitantes perguntaram ao assistente, sem dados de quem perguntou. No topo aparecem as que **ficaram sem resposta** porque a informação não estava na sua página, com um botão para **adicioná-las como pergunta frequente** em um clique. E se alguma ficou sem resposta na semana, você recebe um **resumo por e-mail** (dá para desativar em Preferências). As que você já viu podem ser marcadas com **Já vi** para não esconderem as novas (dá para recuperá-las com **Desfazer**), com **Ver mais** você chega às mais antigas e, se o assistente tinha respondido, a pergunta frequente abre **com a resposta já preenchida** para você só revisar.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4221
    {
        id: '2026-11-08-venue-experience-services-editor',
        publishedAt: '2026-11-10T01:05:30Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Un editor de servicios más claro para tu local o experiencia',
            en: 'A clearer services editor for your venue or experience',
            pt: 'Um editor de serviços mais claro para seu local ou experiência'
        },
        body: {
            es: 'Los servicios destacados aparecen primero, hay un buscador y el resto se ordena por categorías. Además podés marcar cada servicio como **privado** o **compartido**, y como **todo el año** o **de temporada**, y se muestra en tu ficha pública. Sumamos nuevos servicios pensados para el Litoral y la cocina **Parrilla**.',
            en: 'Featured services show up first, there is a search box, and the rest is grouped by category. You can also mark each service as **private** or **shared**, and as **year-round** or **seasonal**, and it shows on your public listing. We added new services for the Litoral region and the **Parrilla** cuisine.',
            pt: 'Os serviços em destaque aparecem primeiro, há um buscador e o restante fica organizado por categorias. Você também pode marcar cada serviço como **privado** ou **compartilhado**, e como **o ano todo** ou **de temporada**, e isso aparece na sua página pública. Adicionamos novos serviços pensados para o Litoral e a culinária **Parrilla**.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4217, #4228
    {
        id: '2026-11-08-listing-policies',
        publishedAt: '2026-11-10T00:05:30Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Normas y políticas en tu ficha',
            en: 'House rules and policies on your listing',
            pt: 'Normas e políticas na sua página'
        },
        body: {
            es: 'Tu ficha ahora muestra un bloque de **Normas y políticas**: medios de pago, mascotas (sí, no o a consultar), fumar y eventos. En alojamientos suma check-in, check-out y cantidad de noches. Las editás desde el nuevo panel **Políticas** del editor, y el filtro de alojamientos que aceptan mascotas ahora usa esa información.',
            en: 'Your listing now shows a **House rules and policies** block: payment methods, pets (yes, no or on request), smoking and events. For stays it also includes check-in, check-out and number of nights. You edit them from the new **Policies** panel in the editor, and the pet-friendly filter now uses that information.',
            pt: 'Sua página agora mostra um bloco de **Normas e políticas**: formas de pagamento, animais de estimação (sim, não ou sob consulta), fumar e eventos. Nas hospedagens inclui também check-in, check-out e quantidade de noites. Você as edita no novo painel **Políticas** do editor, e o filtro de hospedagens que aceitam animais agora usa essa informação.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4200
    {
        id: '2026-11-07-publish-bars-and-boliches-in-comer-y-salir',
        publishedAt: '2026-11-09T23:05:30Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Publicá tu bar o tu boliche en Comer y salir',
            en: 'List your bar or nightclub in Comer y salir',
            pt: 'Publique seu bar ou sua balada no Comer y salir'
        },
        body: {
            es: 'Al cargar tu local elegís sus rubros, **Gastronomía** y **Noche**, y te preseleccionamos los que corresponden a su tipo. Los locales de noche suman la sección **Info para salir** (entrada, edad mínima y código de vestimenta) y aparecen en la nueva colección **Noche** de Comer y salir. Si sacás un rubro, te avisamos qué deja de verse, y tus datos quedan guardados por si lo volvés a agregar.',
            en: 'When you add your venue you choose its business lines, **Food** and **Nightlife**, and we preselect the ones that fit its type. Nightlife venues get the **Night out info** section (entry, minimum age and dress code) and appear in the new **Nightlife** collection in Comer y salir. If you remove a business line, we tell you what stops being shown, and your data stays saved in case you add it back.',
            pt: 'Ao cadastrar seu local, você escolhe os ramos, **Gastronomia** e **Noite**, e pré-selecionamos os que combinam com o tipo. Os locais noturnos ganham a seção **Info para sair** (entrada, idade mínima e traje) e aparecem na nova coleção **Noite** do Comer y salir. Se você tirar um ramo, avisamos o que deixa de aparecer, e seus dados ficam salvos caso você o adicione de novo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4161
    {
        id: '2026-11-06-amenity-details-and-feature-categories',
        publishedAt: '2026-11-06T22:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Contá si cada comodidad es privada o compartida, y si está todo el año',
            en: 'Say whether each amenity is private or shared, and whether it is available year-round',
            pt: 'Informe se cada comodidade é privativa ou compartilhada, e se está disponível o ano todo'
        },
        body: {
            es: 'En **Servicios y comodidades**, cada comodidad marcada tiene **Detalles**: podés indicar si es de uso privado o compartido y si está todo el año o es de temporada. Los huéspedes lo ven en la ficha. Además, las características ahora están ordenadas por categoría y hay grupos nuevos de comodidades, como Estacionamiento, Lavandería y Bienestar.',
            en: 'In **Services and amenities**, each checked amenity has **Details**: you can say whether it is private or shared, and whether it is available year-round or seasonal. Guests see it on your listing. Features are now grouped by category, and there are new amenity groups such as Parking, Laundry and Wellness.',
            pt: 'Em **Serviços e comodidades**, cada comodidade marcada tem **Detalhes**: você pode informar se é de uso privativo ou compartilhado e se está disponível o ano todo ou na temporada. Os hóspedes veem isso no anúncio. Além disso, as características agora estão organizadas por categoria e há novos grupos de comodidades, como Estacionamento, Lavanderia e Bem-estar.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4157
    {
        id: '2026-11-06-complete-amenity-filter-in-listings',
        publishedAt: '2026-11-06T21:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El filtro de comodidades de alojamientos ahora muestra todas',
            en: 'The accommodation amenity filter now lists them all',
            pt: 'O filtro de comodidades das hospedagens agora mostra todas'
        },
        body: {
            es: 'En el listado de alojamientos, el filtro de **Servicios** muestra todas las comodidades de alojamiento, y solo esas: ya no faltan opciones ni aparecen las de restaurantes o experiencias.',
            en: 'In the accommodation listing, the **Services** filter shows every accommodation amenity, and only those: no options are missing and restaurant or experience amenities no longer appear.',
            pt: 'Na listagem de hospedagens, o filtro de **Serviços** mostra todas as comodidades de hospedagem, e só elas: não faltam opções e as de restaurantes ou experiências não aparecem mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4143
    {
        id: '2026-11-05-choose-a-plan-from-your-trial',
        publishedAt: '2026-11-06T20:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Elegí tu plan desde tu prueba gratis',
            en: 'Choose your plan from your free trial',
            pt: 'Escolha seu plano a partir do seu teste grátis'
        },
        body: {
            es: 'En **Mi cuenta → Suscripción**, la tarjeta de tu prueba gratis ahora tiene el botón «Elegí tu plan», que te lleva directo a los planes de esa ficha, también cuando la prueba ya terminó.',
            en: 'In **My account → Subscription**, your free trial card now has a "Choose your plan" button that takes you straight to the plans for that listing, even after the trial has ended.',
            pt: 'Em **Minha conta → Assinatura**, o cartão do seu teste grátis agora tem o botão «Escolha seu plano», que leva direto aos planos desse anúncio, inclusive quando o teste já terminou.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4144
    {
        id: '2026-11-05-why-checkout-asks-for-your-email',
        publishedAt: '2026-11-06T19:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Ahora queda claro por qué el pago te pide el email de Mercado Pago',
            en: 'The checkout now explains why it asks for your Mercado Pago email',
            pt: 'O pagamento agora explica por que pede o email do Mercado Pago'
        },
        body: {
            es: 'Al suscribirte, el campo de email explica que Mercado Pago sólo acepta el pago desde la cuenta con ese email. Viene con el de tu cuenta de Hospeda: cambialo sólo si en Mercado Pago usás otro.',
            en: 'When you subscribe, the email field explains that Mercado Pago only accepts payment from the account with that email. It comes filled in with your Hospeda email: change it only if you use a different one in Mercado Pago.',
            pt: 'Ao assinar, o campo de email explica que o Mercado Pago só aceita o pagamento da conta com esse email. Ele já vem com o email da sua conta Hospeda: altere apenas se você usa outro no Mercado Pago.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4109
    {
        id: '2026-11-05-paying-keeps-your-published-listings',
        publishedAt: '2026-11-06T18:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Al pasar de la prueba gratis a un plan, tus fichas publicadas siguen igual',
            en: 'Moving from the free trial to a plan keeps your published listings as they are',
            pt: 'Ao passar do teste grátis para um plano, seus anúncios publicados continuam iguais'
        },
        body: {
            es: 'Si tu plan permite menos alojamientos de los que cargaste, al contratarlo quedan publicados los que publicaste más recientemente, los mismos que ya estaban en línea durante la prueba.',
            en: 'If your plan allows fewer properties than you have listed, the ones you published most recently stay published when you subscribe — the same ones that were live during your trial.',
            pt: 'Se o seu plano permite menos hospedagens do que você cadastrou, ao contratá-lo continuam publicadas as que você publicou mais recentemente, as mesmas que já estavam no ar durante o teste.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4111, #4132
    {
        id: '2026-11-05-price-on-request-cards',
        publishedAt: '2026-11-06T17:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los alojamientos sin precio ahora dicen «Precio a consultar»',
            en: 'Properties without a price now say “Price on request”',
            pt: 'Hospedagens sem preço agora dizem “Preço sob consulta”'
        },
        body: {
            es: 'En los listados, en la home y en el mapa, las tarjetas de alojamientos sin precio cargado muestran «Precio a consultar» y un botón **Consultar disponibilidad** que lleva a la ficha. Todas las tarjetas tienen el precio y el botón a la misma altura.',
            en: 'In listings, on the home page and on the map, cards for properties with no price show “Price on request” and a **Check availability** button that takes you to the listing. Every card shows the price and the button at the same height.',
            pt: 'Nas listagens, na página inicial e no mapa, os cartões de hospedagens sem preço mostram “Preço sob consulta” e um botão **Consultar disponibilidade** que leva ao anúncio. Todos os cartões mostram o preço e o botão na mesma altura.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4116
    {
        id: '2026-11-05-import-your-first-listing-without-a-plan',
        publishedAt: '2026-11-06T16:01:16Z',
        highlight: false,
        roles: ['USER', 'HOST'],
        section: 'accommodation',
        title: {
            es: 'Importá tu primer alojamiento desde un link, aunque todavía no tengas plan',
            en: 'Import your first property from a link, even before you have a plan',
            pt: 'Importe sua primeira hospedagem a partir de um link, mesmo sem ter um plano'
        },
        body: {
            es: 'Si estás por publicar tu primer alojamiento, en **Publicar** podés pegar el link de tu ficha en otro sitio y te armamos el alta con esos datos para que la revises. Ya no te pedimos un plan para eso.',
            en: 'If you are about to list your first property, in **Publish** you can paste the link to your listing on another site and we fill in the form with that information for you to review. You no longer need a plan for that.',
            pt: 'Se você está prestes a publicar sua primeira hospedagem, em **Publicar** você pode colar o link do seu anúncio em outro site e preenchemos o cadastro com esses dados para você revisar. Não pedimos mais um plano para isso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4112
    {
        id: '2026-11-05-phone-numbers-as-you-write-them',
        publishedAt: '2026-11-06T15:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Escribí tu teléfono como siempre: nosotros lo ordenamos',
            en: 'Type your phone number however you like: we tidy it up',
            pt: 'Digite seu telefone como de costume: nós organizamos'
        },
        body: {
            es: 'En **Contacto y redes** podés cargar el teléfono y el WhatsApp con espacios, guiones, paréntesis, el 0 o el 15, por ejemplo `3442 45-2345` o `+54 9 3442 45-2345`. Lo guardamos en un único formato. Si el número no es válido, te decimos cómo escribirlo.',
            en: 'In **Contact and social**, you can enter your phone and WhatsApp with spaces, dashes, brackets, the leading 0 or the 15, for example `3442 45-2345` or `+54 9 3442 45-2345`. We save it in a single format. If the number is not valid, we tell you how to write it.',
            pt: 'Em **Contato e redes**, você pode informar o telefone e o WhatsApp com espaços, hífens, parênteses, o 0 ou o 15, por exemplo `3442 45-2345` ou `+54 9 3442 45-2345`. Guardamos tudo em um único formato. Se o número não for válido, dizemos como escrevê-lo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4110
    {
        id: '2026-11-05-cover-photo-outside-the-cap',
        publishedAt: '2026-11-06T14:01:16Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'La foto principal ya no ocupa un lugar de tu galería',
            en: 'Your main photo no longer takes a gallery slot',
            pt: 'A foto principal não ocupa mais um lugar da sua galeria'
        },
        body: {
            es: 'El tope de fotos de tu plan cuenta sólo la galería. Con un tope de 15, podés tener la foto principal y 15 fotos más, y el contador de **Fotos** muestra ese mismo número.',
            en: 'Your plan’s photo cap now counts the gallery only. With a cap of 15, you can have your main photo plus 15 more, and the **Photos** counter shows that same number.',
            pt: 'O limite de fotos do seu plano conta só a galeria. Com um limite de 15, você pode ter a foto principal e mais 15, e o contador de **Fotos** mostra esse mesmo número.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4113, #4133
    {
        id: '2026-11-05-photo-texts-panel-and-reminder',
        publishedAt: '2026-11-06T13:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Los textos de tus fotos ahora se guardan y se cierran solos',
            en: 'Your photo texts now save and close on their own',
            pt: 'Os textos das suas fotos agora são salvos e fecham sozinhos'
        },
        body: {
            es: 'En **Fotos**, al guardar los textos de una foto el panel se cierra solo, sin avisos en el medio, así podés completarlas una tras otra. Si salís de la sección con fotos sin descripción, te avisamos y podés completarlas en el momento o seguir igual.',
            en: 'In **Photos**, saving a photo’s texts now closes the panel on its own, with no prompts in between, so you can fill them in one after another. If you leave the section with photos that have no description, we let you know so you can fill them in right away or carry on.',
            pt: 'Em **Fotos**, ao salvar os textos de uma foto o painel fecha sozinho, sem avisos no meio, para você completá-las uma após a outra. Se você sair da seção com fotos sem descrição, avisamos para você completá-las na hora ou seguir assim mesmo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4114
    {
        id: '2026-11-05-video-link-in-every-plan',
        publishedAt: '2026-11-06T12:01:16Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Ahora podés sumar un video a tu alojamiento desde el plan Básico',
            en: 'You can now add a video to your listing from the Basic plan',
            pt: 'Agora você pode adicionar um vídeo à sua hospedagem a partir do plano Básico'
        },
        body: {
            es: 'En **Fotos**, la sección **Videos** acepta enlaces de YouTube, Vimeo o Dailymotion en todos los planes, incluida la prueba gratis. El video se ve en tu ficha pública.',
            en: 'In **Photos**, the **Videos** section takes YouTube, Vimeo or Dailymotion links on every plan, including the free trial. The video shows on your public listing.',
            pt: 'Em **Fotos**, a seção **Vídeos** aceita links do YouTube, Vimeo ou Dailymotion em todos os planos, incluído o teste grátis. O vídeo aparece no seu anúncio público.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4009, #4097
    {
        id: '2026-11-02-republish-billing-unpublished-venues-and-experiences',
        publishedAt: '2026-11-06T11:01:16Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Volvé a publicar las fichas que tu plan dejó sin publicar',
            en: 'Republish the listings your plan unpublished',
            pt: 'Publique de novo os anúncios que seu plano despublicou'
        },
        body: {
            es: 'En **Mi comercio**, las fichas de comer y salir y de experiencias que quedaron «Sin publicar por tu plan» ahora muestran el botón **Publicar de nuevo**.',
            en: 'In **My business**, food and experience listings marked "Unpublished by your plan" now show a **Publish again** button.',
            pt: 'Em **Meu negócio**, os anúncios de gastronomia e de experiências marcados como «Não publicado pelo seu plano» agora mostram o botão **Publicar de novo**.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4001, #4098
    {
        id: '2026-11-02-out-of-range-listing-pages-show-not-found',
        publishedAt: '2026-11-06T10:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Las páginas de un listado que no existen ahora avisan que no hay nada',
            en: 'Listing pages that do not exist now say so',
            pt: 'Páginas de listagem que não existem agora avisam isso'
        },
        body: {
            es: 'Si entrás a una página de un listado que ya no existe, por ejemplo la 99 de alojamientos, ves la página de «Página no encontrada» en vez de un error o una lista vacía.',
            en: 'If you open a listing page that no longer exists, such as page 99 of stays, you now see the "Page not found" page instead of an error or an empty list.',
            pt: 'Se você abrir uma página de listagem que não existe mais, como a 99 de hospedagens, agora vê a página «Página não encontrada» em vez de um erro ou de uma lista vazia.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4020
    {
        id: '2026-11-02-lifting-a-moderation-keeps-published-listings',
        publishedAt: '2026-11-06T09:01:16Z',
        roles: ['HOST'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'Al levantar una moderación no se baja ninguna ficha publicada',
            en: 'Lifting a moderation never takes down a published listing',
            pt: 'Ao levantar uma moderação nenhuma ficha publicada é despublicada'
        },
        body: {
            es: 'Si una ficha moderada se aprueba de nuevo y tu cupo está lleno, queda aprobada pero sin publicar, y tus fichas ya publicadas siguen visibles. Para publicarla, despublicá otra.',
            en: 'If a moderated listing is approved again and your quota is full, it stays approved but unpublished, and your already published listings stay visible. To publish it, unpublish another one.',
            pt: 'Se uma ficha moderada for aprovada de novo e sua cota estiver cheia, ela fica aprovada mas sem publicar, e suas fichas já publicadas continuam visíveis. Para publicá-la, despublique outra.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4006
    {
        id: '2026-11-02-admin-moderation-terms-list-loads',
        publishedAt: '2026-11-06T08:01:16Z',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        highlight: false,
        title: {
            es: 'La lista de términos de moderación vuelve a cargar',
            en: 'The moderation terms list loads again',
            pt: 'A lista de termos de moderação volta a carregar'
        },
        body: {
            es: 'En el panel de administración, el listado de términos de moderación vuelve a abrirse con su paginación, en lugar de mostrar un error.',
            en: 'In the admin panel, the moderation terms list opens again with its pagination, instead of showing an error.',
            pt: 'No painel de administração, a lista de termos de moderação volta a abrir com sua paginação, em vez de mostrar um erro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4029
    {
        id: '2026-11-03-rich-text-editor-toolbar-dark-mode',
        publishedAt: '2026-11-06T07:01:16Z',
        roles: ['HOST', 'EDITOR'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'El editor de texto se ve bien en modo oscuro',
            en: 'The text editor looks right in dark mode',
            pt: 'O editor de texto fica bom no modo escuro'
        },
        body: {
            es: 'La barra de herramientas y el área de escritura del editor de texto de fichas, notas y eventos ahora usan los colores del modo oscuro, sin el bloque blanco de antes.',
            en: 'The toolbar and writing area of the text editor for listings, posts and events now use dark mode colors, without the white block it had before.',
            pt: 'A barra de ferramentas e a área de escrita do editor de texto de fichas, notas e eventos agora usam as cores do modo escuro, sem o bloco branco de antes.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4000
    {
        id: '2026-11-02-accommodation-save-rejects-unknown-fields',
        publishedAt: '2026-11-06T06:01:16Z',
        roles: ['HOST'],
        section: 'accommodation',
        highlight: false,
        title: {
            es: 'Al guardar un alojamiento, los campos mal enviados ahora avisan',
            en: 'Saving an accommodation now warns about fields sent the wrong way',
            pt: 'Ao salvar uma acomodação, os campos enviados de forma errada agora avisam'
        },
        body: {
            es: 'Si al guardar tu alojamiento se manda un dato que no se puede guardar de esa forma, ahora recibís un error que nombra el campo, en lugar de ver "guardado" sin que se haya guardado nada. Los datos de capacidad, ubicación y precio se guardan como siempre.',
            en: 'If saving your accommodation sends a value that cannot be saved that way, you now get an error naming the field, instead of seeing "saved" when nothing was saved. Capacity, location and price data are saved as usual.',
            pt: 'Se ao salvar sua acomodação for enviado um dado que não pode ser salvo dessa forma, agora você recebe um erro que nomeia o campo, em vez de ver "salvo" sem que nada tenha sido salvo. Os dados de capacidade, localização e preço são salvos como sempre.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #4031
    {
        id: '2026-11-03-accommodation-list-filter-by-currency-and-date',
        publishedAt: '2026-11-06T05:01:16Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los alojamientos se pueden filtrar por moneda y por fecha de alta',
            en: 'Accommodations can now be filtered by currency and listing date',
            pt: 'As acomodações agora podem ser filtradas por moeda e por data de cadastro'
        },
        body: {
            es: 'El listado público de alojamientos ahora respeta el filtro por **moneda** del precio y por **fecha de alta** (desde y hasta). Combinados con el tipo, devuelven solo los alojamientos que cumplen todo.',
            en: 'The public accommodation list now respects the filter by price **currency** and by **listing date** (from and to). Combined with the type, they return only the accommodations that match everything.',
            pt: 'A lista pública de acomodações agora respeita o filtro por **moeda** do preço e por **data de cadastro** (desde e até). Combinados com o tipo, devolvem apenas as acomodações que atendem a tudo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3898
    {
        id: '2026-10-29-restaurants-section-is-now-comer-y-salir',
        publishedAt: '2026-10-30T06:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Restaurantes y bares ahora están en Comer y salir',
            en: 'Restaurants and bars now live in Food & nightlife',
            pt: 'Restaurantes e bares agora estão em Comer e sair'
        },
        body: {
            es: 'La sección de restaurantes, bares y locales tiene nombre nuevo: **Comer y salir**. Los enlaces viejos y los QR impresos siguen funcionando: te llevan solos a la página nueva.',
            en: 'The section for restaurants, bars and venues has a new name: **Food & nightlife**. Old links and printed QR codes keep working: they take you to the new page on their own.',
            pt: 'A seção de restaurantes, bares e locais tem um nome novo: **Comer e sair**. Os links antigos e os QR impressos continuam funcionando: levam você sozinhos à página nova.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3824
    {
        id: '2026-10-26-admin-social-secrets-masked',
        publishedAt: '2026-10-30T05:31:48Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'Los valores secretos de la configuración de redes ya no se muestran',
            en: 'Secret social settings values are no longer shown',
            pt: 'Os valores secretos das configurações de redes não aparecem mais'
        },
        body: {
            es: 'En el panel, la lista y la búsqueda de configuraciones de redes sociales muestran ahora los valores de tipo secreto como «***», igual que en el resto del panel, y nunca en claro.',
            en: 'In the panel, the social settings list and search now show secret-type values as "***", like the rest of the panel, never in plain text.',
            pt: 'No painel, a lista e a busca das configurações de redes sociais agora mostram os valores do tipo secreto como «***», como no resto do painel, e nunca em texto claro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3811
    {
        id: '2026-10-25-listing-summary-in-portuguese',
        publishedAt: '2026-10-30T04:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los listados de Comer y salir y de experiencias se leen en portugués',
            en: 'Food & nightlife and experiences listings now read in Portuguese',
            pt: 'As listagens de Comer e sair e de experiências agora aparecem em português'
        },
        body: {
            es: 'En portugués, la línea que resume cuántos resultados hay y qué filtros aplicaste en Comer y salir y en experiencias ya no aparece en español.',
            en: 'In Portuguese, the line that sums up how many results there are and which filters you applied in Food & nightlife and experiences no longer appears in Spanish.',
            pt: 'Em português, a linha que resume quantos resultados há e quais filtros você aplicou em Comer e sair e em experiências não aparece mais em espanhol.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3833
    {
        id: '2026-10-26-checkout-straight-to-mercadopago',
        publishedAt: '2026-10-30T03:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Suscribirte ahora te lleva directo a Mercado Pago',
            en: 'Subscribing now takes you straight to Mercado Pago',
            pt: 'Assinar agora leva você direto ao Mercado Pago'
        },
        body: {
            es: 'Al confirmar tu suscripción, pasás directamente a pagar en Mercado Pago, sin una pantalla intermedia ni un segundo botón. Si dejaste el pago a medias, volver a elegir el mismo plan te lleva al mismo pago, sin crear otro.',
            en: 'When you confirm your subscription you go straight to pay on Mercado Pago, with no intermediate screen or second button. If you left the payment halfway, choosing the same plan again takes you back to that same payment instead of creating another one.',
            pt: 'Ao confirmar sua assinatura, você vai direto pagar no Mercado Pago, sem uma tela intermediária nem um segundo botão. Se deixou o pagamento pela metade, escolher o mesmo plano de novo leva você ao mesmo pagamento, sem criar outro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3800
    {
        id: '2026-10-25-grace-period-reminders',
        publishedAt: '2026-10-30T02:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Te avisamos antes de que termine el plazo para regularizar tu pago',
            en: 'We remind you before the time to settle your payment runs out',
            pt: 'Avisamos você antes de acabar o prazo para regularizar seu pagamento'
        },
        body: {
            es: 'Si un cobro de tu suscripción no pasa y entrás en el período de gracia, ahora te mandamos un recordatorio por correo unos días antes de que venza y otro el día anterior, una sola vez cada uno.',
            en: 'If a charge on your subscription fails and you enter the grace period, we now email you a reminder a few days before it ends and another the day before, once each.',
            pt: 'Se uma cobrança da sua assinatura não passar e você entrar no período de carência, agora enviamos um lembrete por e-mail alguns dias antes do vencimento e outro no dia anterior, uma única vez cada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3805
    {
        id: '2026-10-25-newsletter-subscribers-list-loads',
        publishedAt: '2026-10-30T01:31:48Z',
        highlight: false,
        roles: ['ADMIN', 'SUPER_ADMIN'],
        section: 'editor',
        title: {
            es: 'El listado de suscriptores al newsletter vuelve a cargar',
            en: 'The newsletter subscribers list loads again',
            pt: 'A lista de assinantes da newsletter volta a carregar'
        },
        body: {
            es: 'En el panel, la lista de suscriptores al newsletter daba error y no mostraba nada. Ahora carga con sus filtros por estado, canal, idioma y búsqueda por email, e incluye a quienes se suscribieron sin tener cuenta.',
            en: 'In the panel, the newsletter subscribers list failed and showed nothing. It now loads with its filters by status, channel, language and email search, and includes people who subscribed without an account.',
            pt: 'No painel, a lista de assinantes da newsletter dava erro e não mostrava nada. Agora carrega com seus filtros por status, canal, idioma e busca por email, e inclui quem se inscreveu sem ter conta.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3726
    {
        id: '2026-10-20-plans-for-every-listing',
        publishedAt: '2026-10-30T00:31:48Z',
        highlight: false,
        section: 'all-owners',
        title: {
            es: 'Nuevos planes para publicar alojamientos, locales de Comer y salir y experiencias',
            en: 'New plans to list accommodations, Food & nightlife venues and experiences',
            pt: 'Novos planos para publicar hospedagens, locais de Comer e sair e experiências'
        },
        body: {
            es: 'Ahora podés publicar tu local gastronómico o tu experiencia, además de tu alojamiento, cada uno con sus propios planes. Empezás con 30 días de prueba gratis, sin cargar tarjeta, y recién después elegís si pagar. Todos los planes para publicar incluyen los beneficios de Turista VIP.',
            en: 'You can now list your food or nightlife venue or your experience, as well as your accommodation, each with its own plans. You start with a 30-day free trial, with no card required, and only then choose whether to pay. Every publishing plan includes the Tourist VIP benefits.',
            pt: 'Agora você pode publicar seu estabelecimento gastronômico ou sua experiência, além da sua hospedagem, cada um com seus próprios planos. Você começa com 30 dias de teste grátis, sem cadastrar cartão, e só depois escolhe se quer pagar. Todos os planos para publicar incluem os benefícios do Turista VIP.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3743
    {
        id: '2026-10-21-passwords-accept-any-symbol',
        publishedAt: '2026-10-29T23:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Tu contraseña puede llevar cualquier símbolo',
            en: 'Your password can include any symbol',
            pt: 'Sua senha pode ter qualquer símbolo'
        },
        body: {
            es: 'Antes, una contraseña con un guion u otro símbolo poco común podía mostrarse en verde y después ser rechazada. Ahora se acepta cualquier símbolo, y lo que ves al escribirla es exactamente lo que se valida al registrarte o al cambiarla.',
            en: 'Previously, a password with a hyphen or another uncommon symbol could show as valid and then be rejected. Now any symbol is accepted, and what you see while typing it is exactly what is checked when you sign up or change it.',
            pt: 'Antes, uma senha com hífen ou outro símbolo pouco comum podia aparecer como válida e depois ser rejeitada. Agora qualquer símbolo é aceito, e o que você vê ao digitá-la é exatamente o que é validado ao se cadastrar ou alterá-la.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3774
    {
        id: '2026-10-23-account-and-forms-polish',
        publishedAt: '2026-10-29T22:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Tu cuenta y los formularios, más prolijos',
            en: 'Your account and forms, tidier',
            pt: 'Sua conta e os formulários, mais caprichados'
        },
        body: {
            es: 'El mapa de la ubicación deja claro cuándo todavía no marcaste el lugar y que el pin se puede arrastrar. «Mis consultas» se lee bien en el celular, y si entrás a cargar eventos sin permiso te explicamos cómo sumarte como editor en lugar de mandarte a tu cuenta sin aviso.',
            en: 'The location map makes it clear when you have not placed the spot yet and that the pin can be dragged. «My enquiries» reads well on mobile, and if you open the event pages without access we explain how to become an editor instead of sending you back to your account without a word.',
            pt: 'O mapa da localização deixa claro quando você ainda não marcou o lugar e que o pino pode ser arrastado. «Minhas consultas» fica legível no celular, e se você abrir as páginas de eventos sem permissão explicamos como virar editor em vez de mandar você para a sua conta sem aviso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3759
    {
        id: '2026-10-23-withdrawal-button-readable',
        publishedAt: '2026-10-29T21:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El botón de arrepentimiento se lee bien en tema claro y oscuro',
            en: 'The withdrawal button is readable in light and dark themes',
            pt: 'O botão de arrependimento fica legível nos temas claro e escuro'
        },
        body: {
            es: 'En la página del botón de arrepentimiento, «Pedir la revocación» ahora tiene buen contraste en los dos temas. Antes, en el tema oscuro, el texto del botón casi no se veía.',
            en: 'On the withdrawal page, «Request revocation» now has good contrast in both themes. Previously, in the dark theme, the button text was barely visible.',
            pt: 'Na página do botão de arrependimento, «Pedir a revogação» agora tem bom contraste nos dois temas. Antes, no tema escuro, o texto do botão quase não aparecia.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3801
    {
        id: '2026-10-25-safer-data-validation',
        publishedAt: '2026-10-29T20:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Actualizamos la validación de datos con un parche de seguridad',
            en: 'We updated data validation with a security patch',
            pt: 'Atualizamos a validação de dados com um patch de segurança'
        },
        body: {
            es: 'La plataforma ahora valida lo que se envía con una versión corregida que no se puede saturar con listas muy grandes. No cambia nada en cómo usás el sitio ni el panel.',
            en: 'The platform now validates what is submitted with a patched version that cannot be overwhelmed by very large lists. Nothing changes in how you use the site or the panel.',
            pt: 'A plataforma agora valida o que é enviado com uma versão corrigida que não pode ser sobrecarregada com listas muito grandes. Nada muda na forma como você usa o site ou o painel.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3775, #3783, #3785, #3792
    {
        id: '2026-10-24-mobile-floating-dock',
        publishedAt: '2026-10-29T19:31:48Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'En el celular, los botones flotantes ya no tapan las tarjetas',
            en: 'On mobile, floating buttons no longer cover the cards',
            pt: 'No celular, os botões flutuantes não cobrem mais os cartões'
        },
        body: {
            es: 'Filtros, Lista/Mapa, la búsqueda con IA y «Volver arriba» ahora están juntos en una barra al pie de la pantalla, que se oculta al bajar y vuelve al subir. Al final de cada listado queda espacio libre, así que ningún precio ni botón queda tapado. Hasta en los celulares más angostos la barra entra en una sola fila.',
            en: 'Filters, List/Map, AI search and "Back to top" now sit together in one bar at the bottom of the screen, which hides as you scroll down and returns as you scroll up. Space is left free at the end of every listing, so no price or button is covered. Even on the narrowest phones the bar fits on a single row.',
            pt: 'Filtros, Lista/Mapa, a busca com IA e «Voltar ao topo» agora ficam juntos em uma barra no rodapé da tela, que se esconde ao rolar para baixo e volta ao rolar para cima. Sobra espaço livre no final de cada listagem, então nenhum preço ou botão fica coberto. Mesmo nos celulares mais estreitos a barra cabe em uma só linha.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    // origin: #3373
    {
        id: '2026-09-22-pages-recover-after-an-outage',
        publishedAt: '2026-10-01T10:45:21Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Si una sección falla, se recupera apenas se arregla',
            en: 'When a section fails, it recovers as soon as it is fixed',
            pt: 'Se uma seção falha, ela se recupera assim que é corrigida'
        },
        body: {
            es: 'Antes, cuando un listado no cargaba, ese error podía quedar guardado hasta dos horas y lo seguías viendo aunque el problema ya estuviera resuelto. Ahora la página vuelve sola en cuanto se arregla.',
            en: 'Previously, when a listing failed to load, that error could stay cached for up to two hours and you kept seeing it even after the problem was fixed. Now the page comes back on its own as soon as it is resolved.',
            pt: 'Antes, quando uma listagem não carregava, esse erro podia ficar guardado por até duas horas e você continuava vendo-o mesmo depois de o problema ser resolvido. Agora a página volta sozinha assim que é corrigida.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #3379
    {
        id: '2026-09-22-rss-feeds-signal-outages',
        publishedAt: '2026-10-01T09:45:21Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los feeds RSS avisan cuando algo falla, en vez de aparecer vacíos',
            en: 'RSS feeds now signal an outage instead of looking empty',
            pt: 'Os feeds RSS avisam quando algo falha, em vez de aparecerem vazios'
        },
        body: {
            es: 'Si seguís las publicaciones o los eventos por RSS, un problema temporal ya no te llega como un feed sin novedades: tu lector entiende que hubo un error y vuelve a intentar.',
            en: 'If you follow posts or events via RSS, a temporary problem no longer reaches you as a feed with no news: your reader understands there was an error and tries again.',
            pt: 'Se você acompanha as publicações ou os eventos por RSS, um problema temporário não chega mais como um feed sem novidades: seu leitor entende que houve um erro e tenta de novo.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    // origin: #3370
    {
        id: '2026-09-22-double-click-save-no-longer-errors',
        publishedAt: '2026-10-01T08:45:21Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'EDITOR'],
        section: 'all-owners',
        title: {
            es: 'Guardar dos veces seguidas ya no te da un error',
            en: 'Saving twice in a row no longer gives you an error',
            pt: 'Salvar duas vezes seguidas não gera mais um erro'
        },
        body: {
            es: 'Si hacés doble clic o tenés dos pestañas abiertas editando lo mismo, el sistema reconoce que es la misma acción repetida en lugar de cortar con un error.',
            en: 'If you double-click or have two tabs open editing the same thing, the system recognises it as the same repeated action instead of failing with an error.',
            pt: 'Se você clicar duas vezes ou tiver duas abas abertas editando a mesma coisa, o sistema reconhece que é a mesma ação repetida em vez de falhar com um erro.'
        },
        translations: { en: 'declared', pt: 'declared' }
    },
    {
        id: '2026-09-08-mobile-menu-single-controls',
        publishedAt: '2026-09-23T15:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El menú del celular ya no repite los mismos botones',
            en: 'The mobile menu no longer repeats the same buttons',
            pt: 'O menu do celular não repete mais os mesmos botões'
        },
        body: {
            es: 'Los controles de idioma y preferencias aparecían dos veces al abrir el menú en pantallas chicas. Ahora hay uno solo de cada uno.',
            en: 'The language and preference controls used to appear twice when opening the menu on small screens. Now there is only one of each.',
            pt: 'Os controles de idioma e preferências apareciam duas vezes ao abrir o menu em telas pequenas. Agora há apenas um de cada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-dialog-back-button',
        publishedAt: '2026-09-23T14:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'El botón «atrás» del celular cierra el diálogo, no la página',
            en: 'The phone back button closes the dialog, not the page',
            pt: 'O botão «voltar» do celular fecha o diálogo, não a página'
        },
        body: {
            es: 'Si tenés abierto un diálogo y apretás «atrás», ahora se cierra el diálogo y te quedás donde estabas, en vez de salir de la ficha entera.',
            en: 'If a dialog is open and you press “back”, the dialog now closes and you stay where you were, instead of leaving the whole listing.',
            pt: 'Se um diálogo está aberto e você aperta «voltar», agora o diálogo fecha e você permanece onde estava, em vez de sair da ficha inteira.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-public-user-listings-are-actor-blind',
        publishedAt: '2026-09-23T13:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Tus borradores no se ven desde tu perfil público',
            en: 'Your drafts don’t show on your public profile',
            pt: 'Seus rascunhos não aparecem no seu perfil público'
        },
        body: {
            es: 'La lista pública de alojamientos de un anfitrión muestra únicamente los publicados. Un alojamiento en borrador o privado ya no aparece ahí para nadie, ni siquiera para vos mismo estando conectado.',
            en: "A host's public list of accommodations shows only the published ones. A draft or private accommodation no longer appears there for anyone, not even for you while signed in.",
            pt: 'A lista pública de acomodações de um anfitrião mostra apenas as publicadas. Uma acomodação em rascunho ou privada não aparece mais ali para ninguém, nem mesmo para você quando está conectado.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-single-brand-phone-number',
        publishedAt: '2026-09-23T12:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Un solo teléfono de contacto en todo el sitio',
            en: 'A single contact phone number across the whole site',
            pt: 'Um único telefone de contato em todo o site'
        },
        body: {
            es: 'El teléfono de Hospeda aparecía con formatos distintos según la página. Ahora es el mismo número en todas: en el botón de WhatsApp, en el enlace para llamar y en el texto visible.',
            en: "Hospeda's phone number used to appear in different formats depending on the page. Now it is the same number everywhere: on the WhatsApp button, on the call link and in the visible text.",
            pt: 'O telefone da Hospeda aparecia em formatos diferentes conforme a página. Agora é o mesmo número em todas: no botão de WhatsApp, no link para ligar e no texto visível.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-host-trade-benefit-usage-and-reviews',
        publishedAt: '2026-09-23T11:25:19Z',
        highlight: true,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Registrá el uso del beneficio y valorá a los proveedores',
            en: 'Record benefit usage and rate providers',
            pt: 'Registre o uso do benefício e avalie os fornecedores'
        },
        body: {
            es: 'El proveedor registra que te atendió y a vos te llega un pedido de confirmación de un solo clic. Una vez confirmado, podés dejarle una valoración pública, y él puede responderte. Sólo cuentan los usos confirmados.',
            en: 'The provider records that they served you and you get a one-click confirmation request. Once confirmed, you can leave them a public review, and they can reply to you. Only confirmed uses count.',
            pt: 'O fornecedor registra que atendeu você, e você recebe um pedido de confirmação com um só clique. Depois de confirmado, você pode deixar uma avaliação pública para ele, e ele pode responder. Só contam os usos confirmados.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-uploaded-photos-optimised-cards',
        publishedAt: '2026-09-23T10:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Las fotos que subís se muestran optimizadas en las tarjetas',
            en: 'The photos you upload are shown optimized on cards',
            pt: 'As fotos que você envia aparecem otimizadas nos cartões'
        },
        body: {
            es: 'Al subir una foto a tu ficha, la miniatura del listado se sirve ya redimensionada, así que la página carga más liviana sin que la imagen se vea peor.',
            en: 'When you upload a photo to your listing, the thumbnail in the results list is served already resized, so the page loads lighter without the image looking worse.',
            pt: 'Ao enviar uma foto para sua ficha, a miniatura da lista já vem redimensionada, então a página carrega mais leve sem a imagem ficar pior.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-provider-signup-benefit-value',
        publishedAt: '2026-09-23T09:25:19Z',
        highlight: false,
        section: 'provider',
        title: {
            es: 'El alta de proveedor sólo pide el valor cuando hace falta',
            en: 'Provider signup only asks for the value when it is needed',
            pt: 'O cadastro de fornecedor só pede o valor quando é necessário'
        },
        body: {
            es: 'Si tu beneficio es un porcentaje o un monto fijo, el formulario te pide el valor. Si es un 2x1 o una condición especial, ese campo directamente no aparece.',
            en: 'If your benefit is a percentage or a fixed amount, the form asks for the value. If it is a two-for-one or a special condition, that field simply does not appear.',
            pt: 'Se o seu benefício é uma porcentagem ou um valor fixo, o formulário pede o valor. Se é um 2x1 ou uma condição especial, esse campo simplesmente não aparece.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-ai-chat-answers-from-listing-faqs',
        publishedAt: '2026-09-23T08:25:19Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'El asistente responde con los datos reales de la ficha',
            en: 'The assistant answers with the listing’s real data',
            pt: 'O assistente responde com os dados reais da ficha'
        },
        body: {
            es: 'Si preguntás por el horario de ingreso o si aceptan mascotas, la respuesta sale de las preguntas frecuentes que cargó el anfitrión, no de un texto genérico.',
            en: 'If you ask about check-in times or whether pets are allowed, the answer comes from the FAQs the host filled in, not from generic text.',
            pt: 'Se você pergunta sobre o horário de check-in ou se aceitam pets, a resposta vem das perguntas frequentes que o anfitrião cadastrou, não de um texto genérico.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-slug-stays-put-after-publishing',
        publishedAt: '2026-09-23T07:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'El enlace de tu ficha no cambia solo al renombrarla',
            en: 'Your listing’s link no longer changes on its own when renamed',
            pt: 'O link da sua ficha não muda sozinho ao renomeá-la'
        },
        body: {
            es: 'Mientras la ficha está en borrador, el enlace sigue al nombre. Una vez publicada, cambiar el nombre ya no cambia el enlace salvo que lo pidas: te avisamos que Google y lo que hayas compartido apuntan al anterior.',
            en: 'While the listing is a draft, the link follows the name. Once published, renaming no longer changes the link unless you ask for it: we warn you that Google and anything you shared point to the old one.',
            pt: 'Enquanto a ficha está em rascunho, o link acompanha o nome. Depois de publicada, renomear não muda mais o link a não ser que você peça: avisamos que o Google e o que você compartilhou apontam para o anterior.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-bulk-photo-upload',
        publishedAt: '2026-09-23T06:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Subí muchas fotos de una sola vez',
            en: 'Upload many photos at once',
            pt: 'Envie várias fotos de uma vez só'
        },
        body: {
            es: 'Podés cargar una tanda entera de fotos sin que el sistema te corte a mitad de camino. Y si alguna vez llegás al límite, el aviso te lo dice en tu idioma.',
            en: 'You can upload a whole batch of photos without the system cutting you off halfway. And if you ever hit the limit, the notice tells you in your own language.',
            pt: 'Você pode enviar um lote inteiro de fotos sem que o sistema interrompa no meio do caminho. E, se algum dia atingir o limite, o aviso aparece no seu idioma.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-listing-editor-form-polish',
        publishedAt: '2026-09-23T05:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'El editor de tu ficha quedó más prolijo',
            en: 'Your listing editor got tidier',
            pt: 'O editor da sua ficha ficou mais organizado'
        },
        body: {
            es: 'Ajustamos el formulario de videos y los botones del editor: las etiquetas ya no se pegan a los campos, los títulos entran en un solo renglón y los botones tienen el tamaño que corresponde.',
            en: 'We tuned the video form and the editor buttons: labels no longer stick to their fields, titles fit on one line and buttons are the right size.',
            pt: 'Ajustamos o formulário de vídeos e os botões do editor: os rótulos não colam mais nos campos, os títulos cabem em uma linha e os botões têm o tamanho certo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-import-listing-keeps-formatting',
        publishedAt: '2026-09-23T04:25:19Z',
        highlight: true,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Importá tu ficha desde otra plataforma sin perder el formato',
            en: 'Import your listing from another platform without losing formatting',
            pt: 'Importe sua ficha de outra plataforma sem perder a formatação'
        },
        body: {
            es: 'Al importar una ficha, la descripción llega completa y con sus párrafos y saltos de línea tal como estaban, en vez de quedar como un bloque de texto corrido.',
            en: 'When importing a listing, the description arrives complete, with its paragraphs and line breaks intact, instead of collapsing into one run-on block.',
            pt: 'Ao importar uma ficha, a descrição chega completa e com seus parágrafos e quebras de linha, em vez de virar um bloco de texto corrido.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-as-photo-or-pdf',
        publishedAt: '2026-09-23T03:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Subí tu carta como foto o PDF, no sólo como enlace',
            en: 'Upload your menu as a photo or PDF, not just a link',
            pt: 'Envie seu cardápio como foto ou PDF, não só como link'
        },
        body: {
            es: 'Ahora tenés tres formas de mostrar la carta: un enlace externo, una foto, un PDF, o cargarla plato por plato. Y el botón de la ficha dice si lo que hay es una foto o un PDF.',
            en: 'You now have three ways to show your menu: an external link, a photo, a PDF, or entering it dish by dish. And the button on your page says whether what is there is a photo or a PDF.',
            pt: 'Agora você tem três formas de mostrar o cardápio: um link externo, uma foto, um PDF, ou cadastrá-lo prato por prato. E o botão da ficha diz se o que há é uma foto ou um PDF.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-no-native-browser-dialogs',
        publishedAt: '2026-09-23T02:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Se terminaron los avisos grises del navegador',
            en: 'No more gray browser pop-ups',
            pt: 'Acabaram os avisos cinza do navegador'
        },
        body: {
            es: 'Borrar una colección, cancelar el boletín o pegar un enlace ya no abren esos cuadros grises del navegador: ahora son diálogos propios, en tu idioma y con el estilo del sitio.',
            en: 'Deleting a collection, unsubscribing from the newsletter or pasting a link no longer open those gray browser boxes: they are now proper dialogs, in your language and in the site’s style.',
            pt: 'Excluir uma coleção, cancelar a inscrição na newsletter ou colar um link não abre mais aquelas caixas cinza do navegador: agora são diálogos próprios, no seu idioma e com o estilo do site.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-single-auth-screen-with-tabs',
        publishedAt: '2026-09-23T01:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Entrar y registrarse, en una sola pantalla',
            en: 'Sign in and sign up on a single screen',
            pt: 'Entrar e cadastrar-se em uma única tela'
        },
        body: {
            es: 'Ahora hay una sola pantalla con dos pestañas. Si cambiás de pestaña, no perdés el email que ya escribiste ni el lugar al que ibas, y podés ver la contraseña que tipeás.',
            en: 'There is now a single screen with two tabs. Switching tabs keeps the email you already typed and where you were heading, and you can reveal the password as you type it.',
            pt: 'Agora há uma única tela com duas abas. Ao trocar de aba você não perde o e-mail já digitado nem para onde ia, e pode ver a senha enquanto digita.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-similar-listings-real-photos',
        publishedAt: '2026-09-23T00:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: '«Alojamientos similares» muestra fotos de verdad',
            en: '“Similar accommodations” shows real photos',
            pt: '«Acomodações similares» mostra fotos de verdade'
        },
        body: {
            es: 'La sección de alojamientos similares al pie de cada ficha ya no muestra recuadros vacíos: cada sugerencia aparece con su propia foto.',
            en: 'The “Similar accommodations” section at the bottom of each listing no longer shows empty boxes: every suggestion comes with its own photo.',
            pt: 'A seção de acomodações similares no rodapé de cada ficha não mostra mais quadros vazios: cada sugestão vem com sua própria foto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-search-ignores-accents',
        publishedAt: '2026-09-22T23:25:19Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Buscá sin tildes y encontrá igual',
            en: 'Search without accents and still find it',
            pt: 'Busque sem acentos e encontre do mesmo jeito'
        },
        body: {
            es: 'Escribir «Colon» encuentra Colón, «Gualeguaychu» encuentra Gualeguaychú y «cabana» encuentra Cabaña. Ya no hace falta acertarle a la tilde ni a la eñe.',
            en: 'Typing “Colon” finds Colón, “Gualeguaychu” finds Gualeguaychú and “cabana” finds Cabaña. You no longer have to get the accent or the ñ right.',
            pt: 'Digitar «Colon» encontra Colón, «Gualeguaychu» encontra Gualeguaychú e «cabana» encontra Cabaña. Não é mais preciso acertar o acento nem o ñ.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-collections-update-without-reload',
        publishedAt: '2026-09-22T22:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Crear una colección ya no recarga la página',
            en: 'Creating a collection no longer reloads the page',
            pt: 'Criar uma coleção não recarrega mais a página'
        },
        body: {
            es: 'Al crear una colección de favoritos aparece al instante en la lista, con su aviso de confirmación, sin que se recargue nada.',
            en: 'When you create a favorites collection it shows up in the list instantly, with its confirmation notice, and nothing reloads.',
            pt: 'Ao criar uma coleção de favoritos ela aparece na hora na lista, com o aviso de confirmação, sem recarregar nada.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-editor-back-button-consistency',
        publishedAt: '2026-09-22T21:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Todos los editores tienen el mismo «Volver»',
            en: 'Every editor has the same “Back”',
            pt: 'Todos os editores têm o mesmo «Voltar»'
        },
        body: {
            es: 'Las secciones del editor comparten un mismo botón «Volver» que te deja siempre en el índice de tu ficha, vengas de donde vengas.',
            en: 'Editor sections now share a single “Back” button that always lands you on your listing’s index, no matter where you came from.',
            pt: 'As seções do editor compartilham um mesmo botão «Voltar» que sempre leva ao índice da sua ficha, venha de onde vier.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-headers-readable',
        publishedAt: '2026-09-22T20:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Los títulos de los menús se distinguen de sus opciones',
            en: 'Menu headings now stand apart from their items',
            pt: 'Os títulos dos menus se distinguem das opções'
        },
        body: {
            es: 'En los menús desplegables, el título de cada grupo se ve claramente distinto de las opciones que agrupa, tanto en modo claro como oscuro.',
            en: 'In dropdown menus, each group heading now looks clearly different from the items it groups, in both light and dark mode.',
            pt: 'Nos menus suspensos, o título de cada grupo fica claramente diferente das opções que agrupa, tanto no modo claro quanto no escuro.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-alt-text-reminder-on-photos',
        publishedAt: '2026-09-22T19:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Te avisamos si tus fotos quedaron sin descripción',
            en: 'We let you know if your photos were left without a description',
            pt: 'Avisamos se suas fotos ficaram sem descrição'
        },
        body: {
            es: 'Al salir de la sección de fotos, si alguna quedó sin texto alternativo te lo recordamos y te explicamos para qué sirve: para los lectores de pantalla y para que Google entienda tu ficha.',
            en: 'When you leave the photos section, if any photo is missing alt text we remind you and explain what it is for: screen readers, and helping Google understand your listing.',
            pt: 'Ao sair da seção de fotos, se alguma ficou sem texto alternativo, nós lembramos você e explicamos para que serve: para os leitores de tela e para o Google entender sua ficha.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-thumbnails-less-covered',
        publishedAt: '2026-09-22T18:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Los botones ya no tapan tus fotos',
            en: 'Buttons no longer cover your photos',
            pt: 'Os botões não cobrem mais suas fotos'
        },
        body: {
            es: 'En la grilla de fotos, los controles pasaron a ocupar menos de la décima parte de cada miniatura, quedan dentro del recuadro y son cómodos de tocar en el celular.',
            en: 'In the photo grid, controls now take up less than a tenth of each thumbnail, stay inside the frame and are comfortable to tap on a phone.',
            pt: 'Na grade de fotos, os controles passaram a ocupar menos de um décimo de cada miniatura, ficam dentro do quadro e são confortáveis de tocar no celular.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-quota-warning-before-upload',
        publishedAt: '2026-09-22T17:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Te avisamos antes de subir más fotos de las que entran',
            en: 'We warn you before uploading more photos than fit',
            pt: 'Avisamos antes de enviar mais fotos do que cabem'
        },
        body: {
            es: 'Si elegís más fotos de las que te quedan libres, te lo decimos con el número exacto antes de subir nada, en vez de cortar a mitad de camino.',
            en: 'If you pick more photos than you have room for, we tell you the exact number before uploading anything, instead of cutting off halfway.',
            pt: 'Se você escolher mais fotos do que o espaço disponível, avisamos o número exato antes de enviar qualquer coisa, em vez de cortar no meio.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-shared-report-view-is-clean',
        publishedAt: '2026-09-22T16:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El informe que compartís se ve limpio',
            en: 'The report you share looks clean',
            pt: 'O relatório que você compartilha aparece limpo'
        },
        body: {
            es: 'La vista compartida de un informe ya no arrastra restos del sitio: quien la abre ve el informe y nada más.',
            en: 'The shared view of a report no longer drags in leftovers from the site: whoever opens it sees the report and nothing else.',
            pt: 'A visualização compartilhada de um relatório não traz mais restos do site: quem abre vê o relatório e nada mais.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-featured-addon-offer-on-editor',
        publishedAt: '2026-09-22T15:25:19Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'La oferta para destacar aparece donde editás tu ficha',
            en: 'The offer to feature your listing shows where you edit it',
            pt: 'A oferta para destacar aparece onde você edita sua ficha'
        },
        body: {
            es: 'Si tu alojamiento todavía no está destacado, en el índice del editor ves la sección «Destacá este alojamiento» con la opción disponible. Si ya lo está por tu plan, la oferta no te molesta.',
            en: 'If your listing is not featured yet, the editor index shows the “Feature this accommodation” section with the available option. If your plan already grants it, the offer stays out of your way.',
            pt: 'Se sua acomodação ainda não está em destaque, o índice do editor mostra a seção «Destaque esta hospedagem» com a opção disponível. Se o seu plano já garante isso, a oferta não incomoda.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-menu-in-three-languages',
        publishedAt: '2026-09-22T14:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Tu carta, en español, inglés y portugués',
            en: 'Your menu in Spanish, English and Portuguese',
            pt: 'Seu cardápio em espanhol, inglês e português'
        },
        body: {
            es: 'Podés cargar el nombre y la descripción de cada sección y cada plato en los tres idiomas. En tu página aparece un selector para que el visitante elija en cuál leerla.',
            en: 'You can enter the name and description of every section and dish in all three languages. Your page shows a picker so visitors choose which one to read it in.',
            pt: 'Você pode cadastrar o nome e a descrição de cada seção e cada prato nos três idiomas. Na sua página aparece um seletor para o visitante escolher em qual ler.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-photo-per-dish',
        publishedAt: '2026-09-22T13:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Una foto por plato en tu carta',
            en: 'A photo per dish on your menu',
            pt: 'Uma foto por prato no seu cardápio'
        },
        body: {
            es: 'Cada plato puede llevar su propia foto, cargada desde la misma fila donde editás el precio, y se muestra junto al plato en tu página.',
            en: 'Each dish can carry its own photo, uploaded from the same row where you edit the price, and it shows next to the dish on your page.',
            pt: 'Cada prato pode ter sua própria foto, enviada da mesma linha onde você edita o preço, e ela aparece ao lado do prato na sua página.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-dietary-options-filter',
        publishedAt: '2026-09-22T12:25:19Z',
        highlight: true,
        roles: ['USER', 'VENUE_OWNER'],
        section: 'traveler',
        title: {
            es: 'Filtrá restaurantes por opciones sin gluten, veganas o sin lactosa',
            en: 'Filter restaurants by gluten-free, vegan or lactose-free options',
            pt: 'Filtre restaurantes por opções sem glúten, veganas ou sem lactose'
        },
        body: {
            es: 'Los restaurantes pueden declarar si tienen opciones sin gluten, veganas o sin lactosa, y aparecen en la sección «Características» de su página. Vos podés filtrar el listado por eso.',
            en: 'Restaurants can declare whether they offer gluten-free, vegan or lactose-free options, shown in the “Features” section of their page. You can filter the list by them.',
            pt: 'Os restaurantes podem declarar se têm opções sem glúten, veganas ou sem lactose, mostradas na seção «Características» da página. Você pode filtrar a lista por isso.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-multi-vertical-subscription-card',
        publishedAt: '2026-09-22T11:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Si tenés varias suscripciones, las ves todas',
            en: 'If you have several subscriptions, you see them all',
            pt: 'Se você tem várias assinaturas, vê todas'
        },
        body: {
            es: 'Cuando tenés más de una suscripción activa, tu cuenta te lo dice y el panel se abre con una pestaña por rubro, en vez de mostrarte sólo una y esconder el resto.',
            en: 'When you hold more than one active subscription, your account says so and the panel opens with one tab per category, instead of showing only one and hiding the rest.',
            pt: 'Quando você tem mais de uma assinatura ativa, sua conta informa isso e o painel abre com uma aba por ramo, em vez de mostrar só uma e esconder o resto.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-features-on-listing-pages',
        publishedAt: '2026-09-22T10:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Las páginas de restaurantes y experiencias muestran sus características',
            en: 'Restaurant and experience pages now show their features',
            pt: 'As páginas de restaurantes e experiências mostram suas características'
        },
        body: {
            es: 'Lo que cargó el dueño — desde «actividad al aire libre» hasta «aire acondicionado» — ahora se ve en la página pública, agrupado en «Características» y «Comodidades».',
            en: 'What the owner filled in — from “outdoor activity” to “air conditioning” — now shows on the public page, grouped under “Features” and “Amenities”.',
            pt: 'O que o dono cadastrou — de «atividade ao ar livre» a «ar-condicionado» — agora aparece na página pública, agrupado em «Características» e «Comodidades».'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-cuisine-type-catalog',
        publishedAt: '2026-09-22T09:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'El tipo de local y el tipo de cocina son dos cosas distintas',
            en: 'Venue type and cuisine type are two different things',
            pt: 'O tipo de local e o tipo de cozinha são duas coisas distintas'
        },
        body: {
            es: 'Podés declarar a la vez qué clase de local tenés — cervecería, parrilla, rotisería — y qué cocinas ofrecés, eligiendo más de una de un catálogo.',
            en: 'You can now state both what kind of venue you run — brewpub, grill, deli — and which cuisines you serve, picking more than one from a catalog.',
            pt: 'Você pode declarar ao mesmo tempo que tipo de local tem — cervejaria, churrascaria, rotisseria — e quais cozinhas oferece, escolhendo mais de uma de um catálogo.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-listing-editor-by-sections',
        publishedAt: '2026-09-22T08:25:19Z',
        highlight: true,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'El editor de tu comercio ahora va por secciones',
            en: 'Your business editor now works section by section',
            pt: 'O editor do seu comércio agora vai por seções'
        },
        body: {
            es: 'En vez de un formulario único gigante, ahora editás tu ficha por partes — datos, fotos, horarios, carta — como ya se hacía con los alojamientos. Cada sección se guarda por su cuenta.',
            en: 'Instead of one giant form, you now edit your listing in parts — details, photos, hours, menu — just like accommodations already worked. Each section saves on its own.',
            pt: 'Em vez de um formulário único gigante, agora você edita sua ficha por partes — dados, fotos, horários, cardápio — como já funcionava nas acomodações. Cada seção salva por conta própria.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-addon-raises-listing-quota',
        publishedAt: '2026-09-22T07:25:19Z',
        highlight: false,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Comprar un complemento te sube el cupo al instante',
            en: 'Buying an add-on raises your quota instantly',
            pt: 'Comprar um complemento aumenta sua cota na hora'
        },
        body: {
            es: 'Si llegaste al tope de fichas de tu plan, podés comprar un lugar extra y el cupo sube en el momento, sin cambiar de plan ni esperar al próximo período.',
            en: 'If you hit your plan’s listing cap, you can buy an extra slot and the quota goes up right away, with no plan change and no waiting for the next period.',
            pt: 'Se você atingiu o limite de fichas do seu plano, pode comprar uma vaga extra e a cota sobe na hora, sem trocar de plano nem esperar o próximo período.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-favourites-return-to-the-listing',
        publishedAt: '2026-09-22T06:25:19Z',
        highlight: false,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Guardar un favorito te devuelve al listado con tu filtro',
            en: 'Saving a favorite returns you to the list with your filter',
            pt: 'Salvar um favorito devolve você à lista com seu filtro'
        },
        body: {
            es: 'Si tocás el corazón o el modo comparar desde un listado filtrado, al volver seguís en ese listado con el filtro puesto, y no en tu cuenta.',
            en: 'If you tap the heart or compare mode from a filtered list, you come back to that list with the filter still applied, not to your account page.',
            pt: 'Se você toca no coração ou no modo comparar em uma lista filtrada, ao voltar continua nessa lista com o filtro aplicado, e não na sua conta.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-ai-writing-helpers',
        publishedAt: '2026-09-22T05:25:19Z',
        highlight: false,
        roles: ['HOST', 'VENUE_OWNER', 'EXPERIENCE_OWNER', 'EDITOR'],
        section: 'all-owners',
        title: {
            es: 'Ayuda con IA para escribir y traducir tus textos',
            en: 'AI help to write and translate your copy',
            pt: 'Ajuda com IA para escrever e traduzir seus textos'
        },
        body: {
            es: 'Desde el editor podés pedirle a la IA que mejore un texto o lo traduzca, además del chat de consultas.',
            en: 'From the editor you can ask the AI to improve a text or translate it, alongside the question chat.',
            pt: 'No editor você pode pedir à IA que melhore um texto ou o traduza, além do chat de dúvidas.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-08-whats-new-has-content',
        publishedAt: '2026-09-22T04:25:19Z',
        highlight: false,
        section: 'traveler',
        title: {
            es: 'Esta sección ahora te cuenta lo que cambió',
            en: 'This section now tells you what changed',
            pt: 'Esta seção agora conta o que mudou'
        },
        body: {
            es: '«Qué hay de nuevo» empezó a tener contenido de verdad, y cada novedad le llega sólo a quien le sirve: lo de anfitriones a los anfitriones, lo de restaurantes a los restaurantes.',
            en: '“What’s new” now has real content, and each item reaches only the people it is for: host news to hosts, restaurant news to restaurants.',
            pt: '«O que há de novo» passou a ter conteúdo de verdade, e cada novidade chega só a quem interessa: o de anfitriões aos anfitriões, o de restaurantes aos restaurantes.'
        },
        translations: { en: 'reviewed', pt: 'reviewed' }
    },
    {
        id: '2026-09-05-venue-experience-publish-free-trial',
        publishedAt: '2026-09-07T12:00:00Z',
        highlight: true,
        roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
        section: 'all-owners',
        title: {
            es: 'Publicá tu comercio gratis con la prueba de 30 días',
            en: 'Publish your business for free with the 30-day trial',
            pt: 'Publique seu comércio de graça com o teste de 30 dias'
        },
        body: {
            es: 'El botón de publicar ahora te avisa cuando podés publicar gratis gracias a tu prueba de 30 días, sin pedirte ningún dato de pago.',
            en: 'The publish button now tells you when you can publish for free thanks to your 30-day trial, without asking for any payment details.',
            pt: 'O botão de publicar agora avisa quando você pode publicar de graça graças ao teste de 30 dias, sem pedir nenhum dado de pagamento.'
        }
    },
    {
        id: '2026-09-04-accommodation-videos',
        publishedAt: '2026-09-07T09:00:00Z',
        highlight: false,
        roles: ['HOST'],
        section: 'accommodation',
        title: {
            es: 'Sumá un video a tu alojamiento',
            en: 'Add a video to your listing',
            pt: 'Adicione um vídeo à sua acomodação'
        },
        body: {
            es: 'Ya podés agregar un video a la ficha de tu alojamiento para mostrarlo en movimiento. Aparece en su propia sección, justo después de la descripción.',
            en: 'You can now add a video to your listing page to show it in motion. It appears in its own section, right after the description.',
            pt: 'Agora você pode adicionar um vídeo à ficha da sua acomodação para mostrá-la em movimento. Ele aparece em uma seção própria, logo após a descrição.'
        }
    },
    {
        id: '2026-09-03-ai-chat-venue-experience',
        publishedAt: '2026-09-07T06:00:00Z',
        highlight: true,
        roles: ['USER'],
        section: 'traveler',
        title: {
            es: 'Chat con IA en restaurantes y experiencias',
            en: 'AI chat on restaurants and experiences',
            pt: 'Chat com IA em restaurantes e experiências'
        },
        body: {
            es: 'Ahora podés chatear con un asistente de IA directamente desde la página de un restaurante o una experiencia para resolver tus dudas al instante.',
            en: 'You can now chat with an AI assistant right from a restaurant or experience page to get your questions answered instantly.',
            pt: 'Agora você pode conversar com um assistente de IA diretamente na página de um restaurante ou experiência para tirar suas dúvidas na hora.'
        }
    },
    {
        id: '2026-09-03-venue-daily-menu',
        publishedAt: '2026-09-07T03:00:00Z',
        highlight: false,
        roles: ['VENUE_OWNER'],
        section: 'venue',
        title: {
            es: 'Publicá el menú del día en tu página',
            en: "Publish today's specials on your page",
            pt: 'Publique o cardápio do dia na sua página'
        },
        body: {
            es: 'Ahora podés cargar el menú del día desde tu panel y se muestra automáticamente en tu página mientras esté vigente.',
            en: "You can now add today's specials from your dashboard, and they'll show automatically on your page while they're valid.",
            pt: 'Agora você pode cadastrar o cardápio do dia no seu painel, e ele aparece automaticamente na sua página enquanto estiver válido.'
        }
    }
] satisfies z.input<typeof WhatsNewCatalogSchema>);
