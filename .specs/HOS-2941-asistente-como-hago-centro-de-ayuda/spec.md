---
title: "Assistant: answer «cómo hago…» from the help center, with a new guide on how to stand out in search"
linear: HOS-2941
statusSource: linear
created: 2026-12-08
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - content
  - api
related:
  - HOS-2333
  - HOS-2410
  - HOS-2279
  - HOS-2290
  - HOS-2179
---

# El asistente responde «cómo hago…» con el centro de ayuda

## 1. Resumen

El 07/12/2026, en el smoke del asistente de WhatsApp, el dueño preguntó cómo
mejorar la posición de su local en la búsqueda. El bot contestó: «No pude
encontrar una guía sobre cómo mejorar la posición de tu local».

El bot hizo lo correcto con lo que tenía. El centro de ayuda no tiene esa guía
y, aunque la tuviera, la búsqueda no la encontraría con esas palabras.

Esta spec hace tres cosas:

1. Escribe una guía nueva sobre cómo destacar una ficha en la búsqueda, **solo con
   lo que el código hace hoy** (§3.5).
2. Arregla la búsqueda de `get_help` para que encuentre esa guía y las que ya
   existen con las frases reales de la gente (§3.2 muestra que hoy falla).
3. Propone qué otras guías «cómo hago» faltan y en qué orden escribirlas (§6.4).

`get_help` ya sirve a los dos canales: el registro MCP
(`apps/api/src/mcp/tools/help/get-help.ts:203`) lo reutiliza el agente de
WhatsApp a través de `MCP_TOOL_DEFINITIONS`
(`apps/api/src/whatsapp/agent/tool-adapter.ts:32`, `:230`). No hay código de canal
que escribir.

## 2. Problema

- Falta contenido: de las 107 guías planificadas en HOS-2410 existen 18. Quedan
  120 unidades sin cobertura marcadas `pending-content`
  (`packages/help/coverage-exemptions.json`; el tope está fijado en
  `scripts/__tests__/check-help-coverage.test.ts:46`).
- Falta la guía de destacados. Lo más cercano es `addons.md`, que explica **cómo
  comprar** un complemento, no qué hace ni cómo funciona la posición.
- La búsqueda falla con frases reales (§3.2): 21 de 38 preguntas de dueños
  devuelven vacío y 5 devuelven una guía equivocada.

## 3. Estado actual verificado

Código leído en `origin/staging` (worktree desacoplado, 2026-12-08). Las pruebas de
búsqueda se corrieron contra el índice generado real
(`packages/help/generated/help-index.json`) con el motor real
(`packages/help/src/search.ts`).

### 3.1 Cómo responde `get_help` hoy

- Tool de solo lectura, `READ_OWN`, exenta del control de acceso de IA para que un
  dueño rechazado pueda leer por qué (`get-help.ts:208-211`).
- La pregunta tiene hasta 300 caracteres (`:62`). Con `question` busca en el
  catálogo con `searchOwnerHelp` (`:215-218`); con `topicId` trae un tema directo.
- Devuelve como mucho 3 temas (`HELP_MAX_TOPICS`, `search.ts:45`). El primero trae
  el cuerpo completo; el resto, solo el resumen (`get-help.ts:160-170`).
- Sin coincidencia devuelve `topics: []`, los enlaces a preguntas frecuentes y
  contacto, y la nota `GET_HELP_NO_MATCH_NOTE` que prohíbe inventar pasos
  (`:118-120`, `:185-191`). **Esa nota es la respuesta del 07/12.**
- La pregunta nunca se devuelve, ni se pone en un enlace ni en un log (`:20-21`).
  Consecuencia para esta spec: **no hay telemetría de preguntas sin respuesta**.
  Se mide con una tabla de frases curada (§8), no con logs.
- El agente de WhatsApp no tiene ninguna instrucción propia sobre `get_help`
  (no hay menciones en `apps/api/src/whatsapp`). Llama a la tool por su
  descripción (`get-help.ts:206`). El 07/12 la llamó, así que el enrutamiento
  funciona; el problema es contenido y búsqueda.

### 3.2 La búsqueda y dónde falla

Motor (`packages/help/src/search.ts`):

- Normaliza sin tildes ni mayúsculas (`tokenizeHelpText`, `:107`) y descarta
  palabras de menos de 3 letras y las de `STOP_WORDS` (`:69`, entre ellas «como»,
  «hago», «quiero», «necesito», «ayuda»).
- Una palabra clave de varias palabras puntúa su cantidad de palabras si **todas**
  aparecen en la pregunta (`:249-254`).
- Las conjugaciones solo cuentan **dentro de una frase** de 2 palabras o más
  (`MIN_INFLECTED_PHRASE_WORDS = 2`, `:63`, `:249`; decisión de HOS-2771). Una
  palabra clave suelta solo coincide por prefijo exacto de 4 letras o más.
- Coincide si `keyword >= 1` o `title >= 2` (`:48`, `:51`). Empata por orden del
  índice, que es alfabético por id (`x.order - y.order` en el `sort` de
  `searchOwnerHelp`).

Pruebas (38 preguntas reales de dueños; script de una sola corrida, no se commitea):

| Pregunta | Hoy devuelve | Debería |
|---|---|---|
| «No pude encontrar una guía sobre cómo mejorar la posición de tu local» (07/12) | vacío | la guía nueva |
| «cómo mejoro la posición de mi local» | vacío | la guía nueva |
| «salir primero en la búsqueda» | vacío | la guía nueva |
| «aparecer arriba» | vacío | la guía nueva |
| «destacar mi local» | `addons` | la guía nueva primero |
| «cómo destaco mi alojamiento» | vacío | la guía nueva |
| «cómo bloqueo fechas» | vacío (existe `calendar`) | `calendar` |
| «cómo despublico mi alojamiento» | vacío (existe `pause-resume`) | `pause-resume` |
| «cómo cargo los horarios de mi local» | vacío | guía de horarios (no existe) |
| «cómo cambio mi contraseña» | vacío | guía de perfil (no existe) |
| «cómo veo las estadísticas de mis visitas» | vacío | guía de estadísticas (no existe) |
| «cómo traduzco mi ficha al inglés» | `benefit-usage-provider` | guía de traducciones (no existe) |
| «por qué mi ficha no aparece en el sitio» | `benefit-usage-provider` | `create-listing` o `listing-states` |
| «cómo borro mi ficha» | `benefit-usage-provider` | `delete-listing` |
| «cómo hago un folleto con QR» | `benefit-usage-provider` | guía de folleto (no existe) |
| «cómo importo mi alojamiento de Airbnb» | `calendar` | guía de importar (no existe) |

Totales sobre las 38: **21 vacías, 5 a `benefit-usage-provider` (las 5 mal), 1 a
`calendar` mal**. Hallazgos:

- F-1 **Palabras clave sueltas no conjugan.** `calendar.md` tiene «bloquear» y
  `pause-resume.md` tiene «despublicar»; «bloqueo» y «despublico» no los
  encuentran. Es la regla de HOS-2771 y es correcta para verbos sueltos, pero
  deja sin respuesta a quien conjuga.
- F-2 **Los verbos irregulares no coinciden ni dentro de una frase.** «aparezco»
  no encuentra «aparecer»: sus raíces son `aparezc` y `aparec` (`stemHelpWord`,
  `:165`). «destaco» sí coincide con «destacar» (raíz `destac`).
- F-3 **Un imán de falsos positivos.** `benefit-usage-provider.md:11` tiene la
  palabra clave «mi ficha» (2 palabras). Cualquier pregunta que diga «mi ficha»
  cae ahí aunque hable de otra cosa. Es la causa de las 5 respuestas equivocadas.
- F-4 **«destacar» y «destacado» llevan a `addons`** (`addons.md:19-20`). Esa guía
  explica cómo comprar, no cómo funciona la posición. Con la guía nueva hay que
  que gane la nueva en las frases de «cómo funciona» y `addons` en las de
  «comprar».
- F-5 Lo que sí anda: «cómo subo fotos» → `photos`; «cómo respondo una reseña» →
  `reviews`; «cómo hago una oferta» → `owner-promotions`; «cómo uso el asistente
  de WhatsApp» → `ai-assistants`.

Con los cambios de §6.2 aplicados en una simulación, las 28 frases de §8 dan el
resultado esperado (hoy: 9 de 28).

### 3.3 Las guías que existen

18 artículos en `packages/help/content/es/`, compilados al índice
(`packages/help/src/help-index.ts:13-21`):

- `common/` (13): `addons`, `ai-assistants`, `amenities`, `change-plan`,
  `create-listing`, `delete-listing`, `fix-request`, `help-center`,
  `owner-promotions`, `pause-resume`, `photos`, `publish-requirements`,
  `reviews`.
- `host/` (4): `benefit-usage`, `calendar`, `inquiries`, `provider-directory`.
- `provider/` (1): `benefit-usage-provider`.

Solo hay español: el índice real tiene `locales.es`. Las traducciones a en y pt
vienen después, con marca de traducción automática (HOS-2410 O-7).

Forma de una guía (`packages/help/src/article.schema.ts`): frontmatter con `id`,
`title` (hasta 120), `summary` (hasta 240), `audiences`, `verticals`, `keywords`
(mínimo 1), `destinations`, `public`, `related` (de 2 a 4), `covers` (mínimo 1),
`entryFor`, `reviewedAt`; cuerpo con las cinco secciones: «Qué podés hacer»,
«Cómo se hace» (hasta 12 pasos), «Qué esperar», «Qué NO esperar», «Problemas
comunes». Tope de 5 000 caracteres renderizados (`constants.ts:113`).

### 3.4 Las defensas contra guías desactualizadas

Cuatro guards en el job `Guards` de CI (`.github/workflows/ci.yml:484-511`) y
encadenados en `check:guards` (`package.json:110-113`):

| Guard | Qué frena |
|---|---|
| (a) `check:help-catalog` | Algo del catálogo que no resuelve o no parsea |
| (b) `check:help-coverage` | Una superficie del dueño sin guía ni exención. El tope de `pending-content` baja con cada guía; hoy 120 |
| (c) `check:help-lock` | Código anclado que cambió sin que la guía se revise. `help.lock.json` guarda hash por ancla y `reviewedAt`; se resuelve con `pnpm help:review <id>` |
| (d) `check:help-values` | Precio, nombre de plan o tope de plan escrito en el contenido |

Para escribir la guía nueva importan tres reglas del guard (d)
(`.specs/HOS-2410-centro-de-ayuda/docs/guards.md:188-228`):

- **No se puede nombrar un plan.** Las palabras `basico, basic, profesional,
  professional, premium, gold, silver, vip` fallan el CI. La guía no puede decir
  «con el plan Premium». Dice «los planes que incluyen “Aparecer destacado en
  búsquedas”» y enlaza `{{link:plans:<vertical>|…}}`.
- **No se puede escribir un precio ni una duración con número.** `$5.000` falla;
  «7 días» también (el sustantivo «días» con un número cerca cuenta como tope).
  La guía no dice cuánto cuesta ni cuánto dura cada complemento: lo ve el dueño
  en la página de complementos.
- Los tokens permitidos son solo `{{limit:…}}`, `{{link:…}}` y `{{article:…}}`
  (`tokens.ts:22-23`).

Lo que el guard (c) **no ve**: una fila de la base de datos (qué planes traen
`featured_listing`, qué complementos existen). Por eso la guía no afirma nada sobre
planes concretos (§6.1).

### 3.5 Cómo funciona «destacado» hoy (verificado)

**Qué es.** Cada ficha (alojamiento, comercio, experiencia) tiene una sola columna
de destacado, `featuredByEntitlement`. La escribe `syncListingFeatured`
(`packages/verticals/src/featured/sync-listing-featured.ts:28-113`) cuando cambia la
cobertura (`apps/api/src/utils/listing-featured/featured-sync-listener.ts`, cableado en
`apps/api/src/index.ts`) y la corrige el reconciliador diario
`listing-coverage-reconciler` (según `.specs/HOS-2279-comer-y-salir-featured-event-and-listing-priority/spec.md:30-35`).

**Quién queda destacado:**

- Por plan: si el conjunto efectivo del dueño trae `featured_listing` con valor
  mayor que 0, **todas** sus fichas de esa vertical quedan destacadas
  (`sync-listing-featured.ts:60-62`, `:95`).
- Por complemento: una fuente `ADDON` con alcance `LISTING` cuya versión trae
  `featured_listing` destaca **solo la ficha objetivo** (`:63-87`).
- **La prueba gratis nunca destaca.** Se filtra la fuente `TRIAL` (`:24`, `:42-47`;
  decisión PM-627).

**Qué planes lo traen (según el catálogo en código, NO verificado en la base de
producción):**

- Alojamientos: los planes Profesional y Premium, en la línea base
  (`packages/db/src/migrations/0144_production_plan_catalog.sql:106` para la versión
  del plan `owner-pro` y `:137` para `owner-premium`; la tabla de planes está en
  `:3-5` y las versiones en `:33-34`). El Básico no lo trae.
- Comercios y experiencias: Profesional y Premium, por la migración de datos
  `packages/seed/src/data-migrations/0194-hos-2180-featured-listing-venue-experience-grant.ts`,
  que lee `PRODUCTION_PLAN_FEATURED_LISTING_GRANTS`
  (`packages/seed/src/catalog/next-version-entitlements.ts:261-266`).
- **El pedido de HOS-2941 dice «Premium».** El código dice Profesional **y**
  Premium. Y la spec HOS-2279 (§Resumen) dice solo Premium para Comer y salir. La
  guía no nombra planes, así que el desacuerdo no la rompe, pero hay que
  resolverlo antes de comunicar nada (decisión D-4).

**Complementos de visibilidad.** Hay seis, todos de pago único (`UNA_VEZ`), con
duración fija y alcance a una ficha (`LISTING`): alojamiento, comercio y
experiencia, cada uno en versión corta y versión larga
(`0176_production_catalog_prices_addons.sql:33-38` los complementos, `:40-52` las
versiones con `FIXED_DAYS`, `:66-` los productos con precio y
`compatible_verticals`). La clave que dan es `featured_listing` (`:53-58`).
Valores: 7 y 30 días; $5.000 y $15.000 (`price` 500000 y 1500000 centavos). **La
guía no los escribe** (guard d1/d3).

**Estado de compra.** El `CLAUDE.md` raíz y el informe HOS-2290 dicen que la web
esconde los complementos de pago único hasta HOS-2179. **Ya no es cierto.** HOS-2179
está Done desde 2026-12-05 y `purchasableOffers` deja pasar `PERIODICO` y `UNA_VEZ`
(`apps/web/src/lib/billing/addon-purchase.ts:13-21`). No verifiqué la compra de
punta a punta en staging; el smoke de esta spec lo cubre (§8). El `CLAUDE.md` raíz
queda desactualizado (§6.5).

**Cómo se ordena la búsqueda pública (esto define lo que la guía puede prometer):**

- Los tres listados públicos fuerzan `featuredFirst: true` y el cliente no puede
  apagarlo: alojamientos (`apps/api/src/routes/accommodation/public/list.ts:24-26`,
  `:182`), comercios (`venue/public/list.ts:9`, `:59`) y experiencias
  (`experience/public/list.ts:10`, `:58`).
- El orden es: `featuredByEntitlement DESC`, luego el orden que eligió el visitante
  (puntuación, precio, más nuevos, más guardados, etc.), luego `id DESC` como
  desempate estable (`packages/db/src/models/accommodation/accommodation.model.ts:128-137`,
  `:161-168`, y el desempate en `:134-137`). Comercios y experiencias usan la misma
  columna (`venue.model.ts:41`, `experience.model.ts:39`).
- El orden por defecto del sitio es «destacados» (`DEFAULT_SORT_KEY = 'featured'`,
  `apps/web/src/pages/[lang]/alojamientos/index.astro:102`), que se funde con el pin.
- Solo aparecen fichas publicadas (`accommodation-search-filters.ts:282`;
  `venue.service.ts:506-523`).
- La ficha destacada lleva la insignia «Destacado»
  (`packages/i18n/src/locales/es/accommodations.json:1072`; el campo llega a la web
  en `apps/web/src/lib/api/transforms.ts:2019-2020`).

**Qué significa para lo que se puede prometer:**

- Verdadero: una ficha destacada se muestra **antes que las no destacadas** en los
  listados públicos y lleva la insignia.
- **Falso, no prometer:** «salir primero» o «posición 1». Entre las destacadas no hay
  regla de prioridad por plan ni por antigüedad ni rotación: manda el orden que
  eligió el visitante y, si empata, `id DESC`. Con muchas fichas destacadas en el
  mismo destino, ninguna está garantizada arriba.
- **No prometer otros factores.** En `buildAccommodationOrderBy` no encontré
  puntaje por fotos, reseñas, descripción completa ni respuesta rápida en el orden
  por defecto (solo se verificó el modelo de alojamientos; comercios y experiencias
  comparten el pin `featuredFirstColumn`). Esas cosas ayudan a convertir, o a ganar si el visitante ordena por
  puntuación, pero **no mueven la posición**. La guía las puede nombrar como
  buenas prácticas solo si lo dice así.
- No encontré un control del dueño para destacar una ficha suelta cuando el plan ya
  lo da: el plan destaca todas las de esa vertical (`sync-listing-featured.ts:95`).
- El destacado no es instantáneo garantizado: lo escribe la sincronización por
  aviso de cobertura y el reconciliador diario, y el caché público se revalida
  después del commit (`:109-111`; si la revalidación falla queda viejo hasta el TTL,
  `:21-22`). La guía dice «puede tardar un poco en verse», sin plazo.
- Se pierde con el plan o con el complemento: al vencer o cancelar, la sincronización
  lo apaga (`:96-104`). La guía lo dice sin plazos.

### 3.6 Otros issues relacionados (para no pisarlos)

- HOS-2279 (Comer y salir: evento destacado y prioridad en el listado): cubre
  destacado de **eventos** y la prioridad del local. La guía nueva habla de
  **fichas**. El destacado de evento usa otra clave (`featured_event`) y queda fuera.
- HOS-2290 (verificar que los complementos entregan destacado): su informe confirma
  el escritor y el efecto. Lo único vencido es «no se pueden comprar desde la web».

## 4. Objetivos

- G-1: Una guía nueva, `featured-listing`, que explica qué es destacar, cómo se
  consigue, qué se espera y qué no, sin prometer posición.
- G-2: Las frases reales de la tabla de §8 encuentran la guía correcta en primer
  lugar, con la tabla como test que corre en CI.
- G-3: Quitar las respuestas equivocadas que provoca el imán «mi ficha» (F-3).
- G-4: Que las preguntas conjugadas encuentren las guías que ya existen (F-1, F-2).
- G-5: Una lista priorizada de las demás guías «cómo hago» que faltan, con las
  evidencias de §3.2, para que el dueño elija cuántas escribir ahora (D-1).
- G-6: Los dos canales (MCP y WhatsApp) lo reciben sin cambios propios.

## 5. Fuera de alcance

- NG-1: Cambiar cómo se ordena la búsqueda o crear una prioridad entre destacadas.
- NG-2: Cambiar planes, precios, complementos o catálogo.
- NG-3: El destacado de eventos (HOS-2279, HOS-2288).
- NG-4: Traducir a en y pt. Las guías salen en español, como las 18 actuales
  (HOS-2410 O-7).
- NG-5: Capturas de pantalla de las guías (D-H10 de HOS-2410), salvo que ya estén
  disponibles al implementar.
- NG-6: Escribir las 120 guías pendientes del catálogo. Esta spec propone un lote
  corto (§6.4); el resto sigue en HOS-2410 Fase 5.
- NG-7: Registrar o leer las preguntas de los dueños (`get_help` no las guarda a
  propósito, `get-help.ts:20-21`).
- NG-8: Cambiar la descripción de `get_help` o el prompt del agente de WhatsApp,
  salvo que el smoke muestre que el modelo no llama a la tool (R-4).

## 6. Diseño propuesto

### 6.1 La guía nueva `featured-listing`

Archivo: `packages/help/content/es/common/featured-listing.md`.

Frontmatter propuesto:

- `id: featured-listing`
- `title: "Destacar tu ficha en los resultados de búsqueda"`
- `summary: "Qué significa que tu ficha aparezca destacada, cómo conseguirlo y qué esperar: pasa antes que las no destacadas, pero no hay un primer lugar garantizado."`
  (el resumen se muestra solo; ≤ 240 caracteres)
- `audiences: host, venue, experience`; `verticals: accommodation, venue, experience`
- `public: false` (como `addons`)
- `destinations`: `addons`, `plans` (una por vertical)
- `related: addons, change-plan, photos` (de 2 a 4; `addons` es el que compra)
- `covers`: `entitlement:featured_listing` (compartido con `addons`; permitido,
  catálogo §4.2/S-20), más anclas `file:` para que el guard (c) obligue a revisar
  cuando cambie el comportamiento: `file:packages/verticals/src/featured/sync-listing-featured.ts`,
  `file:packages/db/src/models/accommodation/accommodation.model.ts`,
  `file:apps/api/src/routes/accommodation/public/list.ts`
- `keywords`: ver §6.2.

Cuerpo (borrador de contenido; cada afirmación tiene su cita de §3.5):

- **Qué podés hacer.** Hacer que tu ficha aparezca destacada: en los listados
  públicos se muestra antes que las que no lo están y lleva la insignia
  «Destacado».
- **Cómo se hace.**
  1. Mirá si tu plan lo incluye: en {{link:plans:accommodation|los planes}} (y
     los de comercios y experiencias) busca «Aparecer destacado en búsquedas».
     Si lo incluye, todas tus fichas de ese tipo se destacan solas.
  2. Si tu plan no lo incluye, comprá un complemento de visibilidad en
     {{link:addons|Complementos}}: destaca una ficha por un período.
     Remitir a {{article:addons|comprar un complemento}} para los pasos.
  3. Esperá un poco: el destacado puede tardar en verse en el sitio.
  4. Mirá tu ficha en la búsqueda pública: debe mostrar «Destacado».
- **Qué esperar.** Las fichas destacadas aparecen antes que las demás; la insignia
  «Destacado»; el destacado dura mientras dura el plan o el complemento.
- **Qué NO esperar.**
  - Un primer lugar fijo: entre las destacadas manda el orden que elija quien
    busca.
  - Que la prueba gratis te destaque.
  - Que mejore la posición completar la ficha, tener más fotos o más reseñas: eso
    ayuda a que te elijan, no cambia el lugar.
  - Cambiarle el orden a quien busca: puede ordenar por puntuación o por precio.
- **Problemas comunes.** «Compré un complemento y no veo la insignia»; «Mi plan lo
  incluye y mi ficha no sale destacada» (una ficha sin publicar no aparece en la
  búsqueda; enlazar `{{article:publish-requirements|qué hace falta para publicar}}`);
  «¿Puedo destacar solo una ficha?» (con complemento sí; con plan se destacan todas
  las de ese tipo).

**Promesas prohibidas** (el test de contenido las busca y el revisor las rechaza):

| No escribir | Por qué |
|---|---|
| «salís primero», «primer lugar», «posición 1», «arriba de todo» | Sin garantía (§3.5) |
| El nombre de un plan, un precio o una duración con número | Guard (d) |
| «mejorá tu descripción/fotos/reseñas para subir de posición» | No mueven la posición |
| «aparece al instante» | No es instantáneo |
| «con la prueba gratis aparecés destacado» | PM-627 |
| «con el plan X» | Pendiente de D-4 y de la base de producción |

**Verificación antes de publicar el texto.** El guard (c) no ve la base. Antes de
mergear, una consulta de solo lectura confirma en producción qué versiones vigentes
traen `featured_listing` y que existen y se venden los seis complementos
(`plan_version_entitlement`, `addon_product`). El resultado va como comentario del
issue (no al repo).

### 6.2 Que la búsqueda la encuentre

**Palabras clave propuestas de la guía nueva** (todas probadas contra el motor real y
el índice real; sin regresiones en las frases de control de §8):

`destacar ficha`, `destacar mi local`, `destacar mi alojamiento`,
`destacar mi publicacion`, `destacar mi comercio`, `destacar mi experiencia`,
`ficha destacada`, `aparecer destacado`, `salir primero`, `aparecer primero`,
`aparecer arriba`, `salir arriba`, `primeros lugares`, `primeros resultados`,
`primero en la busqueda`, `arriba en la busqueda`, `mejorar posicion`,
`posicion busqueda`, `posicion resultados`, `posicionamiento`, `ranking`,
`ranking busqueda`, `mas visibilidad`, `visibilidad`, `que me vean`, `destaque`,
`destaques`, `visibility boost`, `aumentar visibilidad`, `mas visitas`,
más `salgo primero`, `aparezco primero` y `aparezco arriba` (verbos irregulares,
F-2: sin ellas, «cómo salgo primero» y «cómo aparezco arriba» no encuentran nada).

Resultado de la simulación (guía virtual con estas palabras, más los arreglos de
abajo, sobre el índice real): **28 de 28** frases de §8 dan el resultado
esperado. Sin los arreglos dan 9 de 28.

**Arreglos a lo que ya existe** (cambian palabras clave de otras guías):

- `benefit-usage-provider.md:11`: cambiar «mi ficha» por «mi ficha de proveedor»
  (3 palabras, no captura «mi ficha» a secas). Quita las 5 falsas de §3.2.
- `calendar.md`: sumar `bloqueo fechas`, `bloquear fechas`, `bloquear dias`.
- `pause-resume.md`: sumar `despublico mi`, `despublicar mi`.
- `delete-listing.md`: sumar `borrar ficha`, `borro mi ficha`, `borrar mi ficha`.
- `create-listing.md`: sumar `mi ficha no aparece`, `no aparece en el sitio` (la
  guía ya tiene el problema «no aparece en el sitio»).
- `addons.md`: quitar `destacar` y `destacado` sueltos (los absorbe la guía nueva) y
  sumar `comprar destaque`. Ver D-3 sobre el reparto entre las dos guías.

**Cambios al motor (opcionales, ver D-2).** El motor no se toca en la propuesta
recomendada: las palabras clave bastan. Si el dueño prefiere atacar la causa:
(a) un mapa chico de verbos irregulares frecuentes (aparezco→aparecer, salgo→salir,
pongo→poner, tengo→tener); (b) conjugación también en palabras sueltas de 6+ letras.
Ambos tienen riesgo de falsos positivos que HOS-2771 buscó evitar.

### 6.3 Test de frases como guard permanente

Un test en `packages/help/test/search-phrases.test.ts`, con la tabla de §8:

- Cada fila: frase → id esperado en primer lugar (o lista exacta, o vacío).
- Incluye negativos: «cómo publico un evento» → vacío (ya existe en
  `search.test.ts`), una pregunta de turista → vacío.
- Falla si una guía nueva cambia el primer resultado de una fila existente.
- Regla de proceso: **cada guía nueva llega con al menos 3 frases en la tabla**. Se
  puede exigir con un test que compare ids del índice con ids de la tabla; las
  guías de HOS-2410 Fase 5 que aún no existen quedan en una lista de excepciones
  que baja con el tiempo, igual que `pending-content`.

### 6.4 Qué otras guías «cómo hago» faltan

Fuente: las 38 preguntas de §3.2, cruzadas con el catálogo de HOS-2410
(`.specs/HOS-2410-centro-de-ayuda/docs/catalog.md`), que ya diseña los 107 artículos.
**No se inventan ids nuevos:** se priorizan los planificados.

| Pregunta real sin respuesta hoy | Guía planificada (id del catálogo) | Cubre (anclas pendientes) | Prioridad propuesta |
|---|---|---|---|
| «cómo cambio mi contraseña / email / teléfono» | `edit-profile`, `password` | 2 + 2 entradas | Alta (pregunta básica) |
| «cómo veo las estadísticas de mis visitas» | `listing-stats` | 4 | Alta (también la pide HOS-2371) |
| «cómo pruebo gratis / qué incluye la prueba» | `free-trial` | 1 | Alta |
| «cómo cargo los horarios de mi local» | `opening-hours` | 2 | Alta |
| «cómo cambio el nombre / la descripción» | `accommodation-basic-info`, `listing-basic-info` | 5 + 2 | Alta |
| «cómo traduzco mi ficha» | `accommodation-translations`, `listing-translations` | 3 + 2 | Media |
| «cómo cargo el menú» | `venue-menu` | 4 | Media (solo comercios) |
| «cómo cargo mi evento» | `venue-events` | 2 | Media |
| «cómo configuro las notificaciones» | `notification-preferences` | 1 | Media |
| «cómo aparezco en Google» | `seo-google` | 1 | Media |
| «cómo hago un folleto con QR» | `listing-brochure-qr` | 3 | Baja |
| «cómo importo mi alojamiento» | `import-from-url` | 2 | Baja |
| «qué incluye mi plan» | `plan-includes` | 6 | Media. Ojo: nombrar planes está prohibido por el guard (d) |
| «cómo agrego preguntas frecuentes» | `accommodation-faqs`, `listing-faqs` | 3 + 2 | Baja |

(«Cómo despublico» y «cómo bloqueo fechas» **no** necesitan guía nueva: solo
palabras clave, §6.2.)

Cada guía que se escribe retira sus entradas `pending-content` y baja
`MAX_PENDING_CONTENT` (`check-help-coverage.test.ts:46`). El lote de esta spec
depende de D-1.

### 6.5 Desactualizaciones a corregir de paso

- `CLAUDE.md` raíz, sección «Billing and verticals»: dice que los complementos
  `UNA_VEZ` están ocultos «until HOS-2179». HOS-2179 cerró; corregir la frase.
  (Documentación aparte: va en un commit propio.)
- `packages/service-core/src/services/entityView/entityView.service.ts:123` tiene su
  propia constante de retención (95) que no coincide con el cron (120). No es de
  esta spec; la corrige HOS-2371 (D-4 de esa spec).

## 7. Criterios de aceptación

- AC-1: **Dado** la frase «No pude encontrar una guía sobre cómo mejorar la
  posición de tu local», **cuando** se llama `get_help` con ella, **entonces** el
  primer tema es `featured-listing`.
- AC-2: **Dado** cada una de las frases 1 a 15 de §8, **entonces** el primer tema es
  `featured-listing`; y en la 16 («cómo compro un destaque») es `addons`.
- AC-3: **Dado** la guía nueva, **cuando** corre `pnpm check:help-values`, **entonces**
  pasa: no hay nombres de plan, precios ni duraciones con número.
- AC-4: **Dado** el texto de la guía, **entonces** no contiene ninguna de las
  «promesas prohibidas» de §6.1; un test lo comprueba con una lista de patrones.
- AC-5: **Dado** un cambio en `sync-listing-featured.ts`, en
  `accommodation.model.ts` o en `routes/accommodation/public/list.ts`, **entonces**
  `check:help-lock` falla hasta que se corra `pnpm help:review featured-listing`.
- AC-6: **Dado** «por qué mi ficha no aparece en el sitio», **entonces** devuelve
  `create-listing` y no `benefit-usage-provider`; y «cómo borro mi ficha» devuelve
  `delete-listing`.
- AC-7: **Dado** «cómo bloqueo fechas» y «cómo despublico mi alojamiento»,
  **entonces** devuelven `calendar` y `pause-resume`.
- AC-8: **Dado** «cómo publico un evento» y una pregunta de turista, **entonces**
  siguen devolviendo vacío.
- AC-9: **Dado** la guía nueva, **entonces** `check:help-catalog`,
  `check:help-coverage` y `check:help-lock` pasan, y `pnpm help:build` deja el
  índice y `help.lock.json` actualizados.
- AC-10: **Dado** un dueño de WhatsApp, **cuando** pregunta «cómo salgo primero en
  la búsqueda», **entonces** el bot responde con los pasos de la guía y los
  enlaces, sin decir «no encontré una guía».
- AC-11: **Dado** el mismo pedido por el MCP, **entonces** la respuesta de
  `get_help` es la misma.
- AC-12: **Dado** la respuesta de la guía, **entonces** ni el bot ni la tool
  afirman un primer lugar ni un plan concreto.
- AC-13: **Dado** cualquier guía nueva de este lote, **entonces** tiene al menos 3
  frases en la tabla de pruebas.
- AC-14: **Dado** que el índice se regenera, **entonces** `pnpm help:build` no deja
  cambios sin commitear (el índice committeado coincide con el contenido).

## 8. Plan de pruebas

| Capa | Qué | Dónde |
|---|---|---|
| Unit (tabla) | Las frases de abajo contra el índice real | `packages/help/test/search-phrases.test.ts` (nuevo) |
| Unit | La guía parsea y cumple el esquema | `packages/help/test/parse-article.test.ts` y `schema.test.ts` (existentes, corren sobre el contenido) |
| Contenido | Sin «promesas prohibidas» en `featured-listing.md` | `packages/help/test/featured-listing-claims.test.ts` (nuevo) |
| Guards | `check:help-catalog`, `-coverage`, `-lock`, `-values` | CI, ya existen |
| API | `get_help` con las frases de destacados devuelve el tema y los enlaces | `apps/api/test/mcp/tools/help/` |
| Smoke staging | WhatsApp y MCP, frases reales; compra de un complemento de visibilidad en sandbox y chequeo de la insignia | tanda |

Tabla de frases (el test las usa tal cual; «→» es el primer resultado esperado):

| # | Frase del dueño | Esperado |
|---|---|---|
| 1 | cómo mejorar la posición de mi local | `featured-listing` |
| 2 | cómo mejoro la posición de mi local | `featured-listing` |
| 3 | quiero salir primero en la búsqueda | `featured-listing` |
| 4 | cómo salgo primero | `featured-listing` |
| 5 | cómo aparezco primero en Hospeda | `featured-listing` |
| 6 | aparecer arriba en los resultados | `featured-listing` |
| 7 | cómo aparezco arriba | `featured-listing` |
| 8 | cómo destaco mi local | `featured-listing` |
| 9 | quiero destacar mi alojamiento | `featured-listing` |
| 10 | cómo destaco mi ficha | `featured-listing` |
| 11 | posición en la búsqueda | `featured-listing` |
| 12 | cómo aparezco en los primeros lugares | `featured-listing` |
| 13 | quiero más visibilidad | `featured-listing` |
| 14 | cómo hago para que me vean más | `featured-listing` |
| 15 | qué es un destaque | `featured-listing` |
| 16 | cómo compro un destaque | `addons` (comprar) |
| 17 | comprar un complemento | `addons` |
| 18 | dar de baja un complemento | `addons` |
| 19 | cómo subo fotos | `photos` |
| 20 | cómo respondo una reseña | `reviews` |
| 21 | cómo hago una promoción | `owner-promotions` |
| 22 | cómo cambio de plan | `change-plan` |
| 23 | cómo bloqueo fechas | `calendar` |
| 24 | cómo despublico mi alojamiento | `pause-resume` |
| 25 | por qué mi ficha no aparece en el sitio | `create-listing` |
| 26 | cómo borro mi ficha | `delete-listing` |
| 27 | cómo publico un evento | vacío |
| 28 | qué hotel me recomendás en Colón | vacío (pregunta de turista) |

Hoy fallan las filas 1 a 15 y 23 a 26 (19 de 28): son el rojo antes del arreglo.
Pasan las filas 16 a 22, 27 y 28 (9 de 28): son la red de seguridad. En la fila 25
el esperado es `create-listing`; la 26, `delete-listing`. El reparto entre
`featured-listing` y `addons` en las filas 15 y 16 es D-3.

## 9. Riesgos

- R-1: La guía envejece si cambia el catálogo (qué planes destacan) porque el guard
  (c) no ve filas de la base. Mitigación: la guía no nombra planes ni precios y
  manda a la página de planes, que lee el catálogo (regla HOS-1967).
- R-2: Más palabras clave aumentan los falsos positivos. Mitigación: la tabla de §8
  y la regla de 3 frases por guía. Hoy se midieron 5 falsos de 38.
- R-3: Las 28 frases pasan en simulación con una guía virtual, no con la real:
  puede haber diferencias (por ejemplo el puntaje de `title`). El test real manda.
- R-4: El 07/12 el modelo llamó a `get_help`, pero no está verificado que lo haga
  siempre para preguntas «cómo mejorar…». Si el smoke muestra lo contrario, se
  ajusta la descripción de la tool (NG-8).
- R-5: El texto afirma cosas de la base de producción (qué planes destacan). Se
  verifica antes de mergear (§6.1) y la guía no las nombra.
- R-6: La insignia y el orden dependen del caché público: tras comprar un
  complemento puede haber un desfase. La guía dice «puede tardar» sin plazo.

## 10. Mapa de archivos

- `packages/help/content/es/common/featured-listing.md` (nuevo)
- `packages/help/content/es/provider/benefit-usage-provider.md` (palabra clave)
- `packages/help/content/es/host/calendar.md`, `common/pause-resume.md`,
  `common/addons.md`, `common/delete-listing.md`, `common/create-listing.md`
  (palabras clave)
- `packages/help/generated/help-index.json`, `packages/help/help.lock.json`
  (generados con `pnpm help:build` y `pnpm help:review`)
- `packages/help/test/search-phrases.test.ts`, `featured-listing-claims.test.ts`
  (nuevos)
- `packages/help/coverage-exemptions.json` y `scripts/__tests__/check-help-coverage.test.ts`
  (solo si una guía del lote retira entradas `pending-content`)
- Opcional (D-2): `packages/help/src/search.ts`
- `CLAUDE.md` (sección de complementos de pago único; commit aparte)

## 11. Decisiones del dueño

### 11.0 Decisiones tomadas (owner, 2026-12-09, también en un comentario de HOS-2941)

- **D-1 → 1 + 2 escalonado.** PR 1: guía `featured-listing` + arreglos de palabras
  clave (§6.2). PR 2, en esta misma spec: las 5 guías de prioridad Alta de §6.4 (perfil
  y contraseña, estadísticas, prueba gratis, horarios, nombre y descripción). Sólo el PR 2
  lleva `Closes HOS-2941`.
- **D-2 → 1.** Sólo palabras clave; no se toca `search.ts`.
- **D-3 → 1.** La guía nueva gana en «cómo funciona / cómo destaco»; `addons` gana en
  «comprar / dar de baja». Se quitan `destacar` y `destacado` sueltos de `addons.md`.
- **D-4 → 1.** La guía no nombra planes; remite a la página de planes. El asistente
  puede personalizar con `get_my_plan`. Sobre la regla de fondo, el owner decidió
  **sólo Premium** en las tres verticales: es otra spec, **HOS-2943**. Medido el
  2026-12-09: hoy el catálogo (prod y staging) da `featured_listing` a Profesional y
  Premium; prod no tiene suscripciones activas en esos planes. Esta guía no depende de
  HOS-2943 porque no nombra planes.
- **D-5 → 1.** Sólo lo verdadero: aparece antes que las no destacadas y con la insignia
  «Destacado». Sin promesa de posición entre destacadas.

Las opciones originales se conservan abajo como registro.

### D-1. Cuántas guías «cómo hago» escribir en esta spec

1. **Solo `featured-listing` + arreglos de palabras clave (recomendada para un
   primer PR).**
   - Qué hace: lo pedido el 08/12, más los arreglos de §6.2.
   - Pros: chico, verificable, resuelve el caso del 07/12.
   - Contras: 21 de 38 preguntas siguen sin guía.
   - Impacto: un PR de contenido y tests.
2. **`featured-listing` + las 5 de prioridad Alta de §6.4** (perfil y contraseña,
   estadísticas, prueba gratis, horarios, nombre y descripción).
   - Pros: cubre las preguntas más básicas.
   - Contras: cada una exige leer el código y pasar el guard (d); es el trabajo de
     HOS-2410 Fase 5, repartido en varios PRs.
   - Impacto: 6 guías, baja el tope de `pending-content` varias veces.
3. **Todo el catálogo pendiente.**
   - Pros: cobertura total.
   - Contras: es HOS-2410 Fase 5 entera (120 unidades); no cabe en esta spec.
   - Impacto: programa aparte.

Recomendación: **1 ahora y 2 como segundo PR de la misma spec**, porque el 07/12 fue
la guía de destacados y el resto se puede ir mergeando por tandas.

### D-2. Cómo arreglar que las conjugaciones no encuentren

1. **Solo palabras clave (recomendada).** Agregar las formas conjugadas y frases
   donde falten (§6.2).
   - Pros: sin riesgo para el motor; se prueba con la tabla.
   - Contras: hay que acordarse en cada guía nueva; los irregulares no se
     generalizan.
   - Impacto: contenido y tests.
2. **Tocar el motor:** mapa de irregulares frecuentes y/o conjugar palabras sueltas.
   - Pros: arregla la causa.
   - Contras: HOS-2771 puso la regla de «frase» justamente para evitar falsos
     positivos ('publico' contra 'publicar'); el motor lo comparte el centro de
     ayuda web.
   - Impacto: `search.ts` y todos sus tests.
3. **Ambas.** Pros: robusto. Contras: más trabajo y más superficie.

### D-3. Cómo repartir «destacar» entre `featured-listing` y `addons`

1. **La guía nueva gana en «cómo funciona / cómo destaco»; `addons` gana en
   «comprar / dar de baja» (recomendada).** Se quitan `destacar` y `destacado`
   sueltos de `addons.md`.
   - Pros: cada pregunta va a la guía que la responde.
   - Contras: el dueño que pregunta «destacar mi local» recibe primero la guía
     de concepto y recién después la de compra (que viene como segundo tema).
2. **Dejar las palabras en `addons` y sumar las nuevas.**
   - Pros: sin cambios en `addons`.
   - Contras: empata por orden del índice y `addons` (alfabético) gana siempre en los
     empates; la guía nueva queda segunda.
3. **Fusionar todo en `addons`.**
   - Pros: una sola guía.
   - Contras: mezcla comprar un complemento con el funcionamiento del destacado;
     rompe el límite de 5 000 caracteres y la regla de HOS-2410 «una pantalla, un
     artículo».

### D-4. Qué se afirma de los planes

Hay un desacuerdo: el pedido dice «Premium»; el código dice Profesional y Premium en
las tres verticales; HOS-2279 dice solo Premium para Comer y salir.

1. **La guía no nombra planes (recomendada).** Remite a la página de planes. El
   guard (d) ya lo exige.
   - Pros: no envejece; evita la contradicción.
   - Contras: el dueño tiene que mirar la página de planes para saber si el suyo
     destaca.
2. **Nombrarlos.** No se puede: falla el CI.
3. **Cambiar el catálogo para que solo Premium destaque.**
   - Es una decisión de producto fuera de esta spec (cambia lo que pagan hoy los
     planes Profesional). Si el dueño la quiere, es otra issue.

En paralelo, ¿cuál es la regla correcta (Profesional y Premium, o solo Premium)?
Se necesita la respuesta del dueño y el chequeo en la base de producción para
cerrar HOS-2279, no para esta guía.

### D-5. Qué decir sobre la posición

1. **Decir solo lo verdadero: «aparece antes que las no destacadas y con la insignia
   “Destacado”» (recomendada).**
   - Pros: no promete nada que no exista.
   - Contras: es menos atractivo que «salí primero».
2. **Pedir antes una regla de prioridad entre destacadas** (por antigüedad del
   destacado, rotación o por plan) y recién ahí hablar de posición.
   - Pros: el producto cumpliría lo que el dueño espera oír.
   - Contras: es una spec de producto y de búsqueda aparte (NG-1), con impacto en
     HOS-2279.
3. **Omitir la posición y hablar solo de visibilidad.**
   - Pros: más corto.
   - Contras: no responde la pregunta del 07/12.
