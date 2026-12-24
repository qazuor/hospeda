---
title: Entrar como otra cuenta en la web, crear cuentas de clientes y vista previa de fichas
linear: HOS-354
statusSource: linear
created: 2026-12-23
type: feature
areas:
  - web
  - api
  - db
  - auth
---

# Entrar como otra cuenta en la web, crear cuentas de clientes y vista previa de fichas

## 1. Summary

Una persona autorizada entra en la web **como** la cuenta de un cliente, durante un rato, y
hace casi todo lo que haría el cliente. Todo queda registrado a nombre de quien realmente lo
hizo. El `SUPER_ADMIN` entra a cualquier cuenta. Los demás, sólo a las cuentas que se les
habilitó, y pueden pedir acceso a otras. También pueden crear la cuenta de un cliente con su
email, prepararle la ficha y avisarle para que la reclame. Al reclamarla, la ficha se publica
sola. Aparte, cualquier ficha sin publicar se puede mostrar con un link de vista previa.

## 2. Problem

- Hay clientes que no saben o no quieren cargar su ficha. Hoy la alternativa es pedirles la
  contraseña.
- Editar una ficha ajena desde la web ya es posible en parte (acción 15), pero no cubre
  publicar, reactivar ni los tableros, y por esa vía no queda registro (§5).
- La única forma de crear la cuenta de otro es el modal del panel. Ahí el operador elige la
  contraseña, el email se marca como verificado sin que nadie lo pruebe y no se obliga a
  cambiar la contraseña.

## 3. Goals

- G-1 Entrar y salir de la cuenta de un cliente desde la web, con aviso visible permanente.
- G-2 Un permiso asignable a cualquier usuario, sin que tenga que ser admin.
- G-3 Acceso total para `SUPER_ADMIN`; acceso por cuenta habilitada para el resto.
- G-4 Pedido de acceso con aprobación del `SUPER_ADMIN`.
- G-5 Registro de cada escritura con la persona real, sea el dueño o alguien que entró como él.
- G-6 Crear la cuenta de un cliente, dejarle la ficha en borrador y que él la reclame probando
  que el email es suyo.
- G-7 Una ruta nueva que nadie clasificó queda bloqueada en este modo.
- G-8 Que el cliente haga lo mínimo: abrir el link, elegir contraseña y aceptar. La ficha se
  publica sola.
- G-9 Mostrar una ficha sin publicar tal como se va a ver, a quien tenga el link.

## 4. Non-goals

- NG-1 Botón o pantalla en el panel admin. Todo vive en la web.
- NG-2 Pasar actor y sujeto por todos los servicios. `updated_by` seguirá diciendo «cliente».
- NG-3 Usar el asistente (MCP) sobre cuentas ajenas: es HOS-2350.
- NG-4 Reactivar los endpoints `impersonate` del plugin `admin()` de Better Auth.
- NG-5 Cambiar el modal «Create host account» del panel. Ver §12.

## 5. Current baseline

Leído en `origin/staging` (`3c62aa2b36` y `9f0db6d5ab`), sin ejecutar.

### 5.1 Decisiones previas

- DEC-AUTH-003 (punto 4) sacó la impersonación entera y dejó previsto el «entrar como» para
  una versión posterior. `V/17` §3.2 y su sección de pendientes fijan la condición: **se
  registra como hecho por quien entró, en nombre del cliente**.
- Los guards `apps/admin/test/no-impersonation.guard.test.ts`, `adm-05-no-impersonate.spec.ts` y
  `apps/api/test/lib/auth-admin-access.test.ts` siguen valiendo y no se tocan: esta spec no usa
  el plugin, ni el permiso `USER_IMPERSONATE`, ni el panel.

### 5.2 Sesiones

- `session.impersonated_by` sigue en la base, sin uso.
- Web y admin tienen instancias de Better Auth, cookies y secretos separados (HOS-2766).
- `authMiddleware` resuelve la sesión y ya consulta la base en cada request
  (`isUserAccessRefused`). `actorMiddleware` calcula roles y permisos desde el usuario de la sesión.
- `cookieCache` puede reconstruir una sesión revocada desde la cookie durante su TTL.
- `createSessionCreateBefore` borra la sesión más vieja al llegar a 10 por usuario y superficie.
  Sin una excepción, entrar como un cliente podría cerrarle una sesión real.

### 5.3 Registro

- `auditMiddleware` existe pero **no está montado en ninguna ruta**. Guarda el cuerpo del
  request y persiste sin esperar el resultado.
- `domain_event` registra altas y ediciones de fichas: `actor_type` es `owner`, `admin`, `job` o
  `provider`, y los campos de contenido van sólo por nombre.
- Las rutas protegidas admiten ediciones ajenas (acción 15), pero ninguna abre el alcance
  `runListingContentCall`. `recordListingSupportEdit` no escribe nada sin él, así que **esas
  ediciones no dejan evento**.
- El reloj de inactividad (`readLastOwnerActAt`) cuenta sólo eventos con `actor_type = 'owner'`.

### 5.4 Cuentas

- `requireEmailVerification` está activo: sin email verificado no se puede iniciar sesión. El
  paso de estado de la persona también rechaza sus operaciones.
- `sendOnSignUp` manda el correo de verificación al registrarse.
- Google y Facebook son proveedores de confianza para vincular cuentas con el mismo email.
- `users.must_change_password` y su gate existen. `alliance_lead` ya usa un token de reclamo.
- `POST /api/v1/admin/auth/signup-as-host` pone `emailVerified: true` y no activa
  `mustChangePassword`.

### 5.5 Fichas sin publicar

- No existe vista previa. Las páginas de detalle leen por slug del endpoint público, que sólo
  devuelve fichas `PUBLISHED`.
- Son tres páginas grandes: alojamiento (1.044 líneas), comer y salir (951) y experiencia (741).
  Las tres declaran su respuesta cacheable en Cloudflare con `applyCacheHeaders`.
- Publicar puede ser rechazado: ficha incompleta, dirección repetida, prueba no disponible o cuenta
  de demostración (`listing-publication.service.ts`).

## 6. Proposed design

### 6.1 Permisos

| Permiso nuevo | Qué permite |
|---|---|
| `ACCOUNT_ACT_AS` | Pedir acceso a cuentas y entrar a las habilitadas |
| `ACCOUNT_ACT_AS_CREATE` | Crear la cuenta de un cliente |
| `ACCOUNT_ACT_AS_MANAGE` | Aprobar, asignar y revocar accesos, y entrar a cualquier cuenta. Exclusivo de `SUPER_ADMIN` |

El código decide por permiso, nunca por rol. `ACCOUNT_ACT_AS_MANAGE` entra en
`SUPER_ADMIN_NON_ACTION_EXCLUSIVE_PERMISSIONS`, así que no se puede asignar a mano.

Quién puede entrar a qué:

| Quién entra | Cuenta común | Cuenta de staff | La propia |
|---|---|---|---|
| Con `ACCOUNT_ACT_AS_MANAGE` | Sí | Sí | No |
| Con `ACCOUNT_ACT_AS` | Sólo con acceso vigente | Nunca, ni asignada | No |

«Cuenta de staff» se define por sus permisos efectivos (acceso al panel), no por una lista de
roles, y se vuelve a evaluar en cada request. Una cuenta eliminada o baneada no admite entrada.

### 6.2 Pedido y asignación de acceso

1. El operador escribe el **email exacto** del cliente y un motivo. No hay buscador ni listado.
2. La respuesta es siempre «Pedido enviado», exista o no la cuenta. Así no se usa para averiguar
   qué emails están registrados.
3. Quienes tienen `ACCOUNT_ACT_AS_MANAGE` reciben un correo y ven el pedido en la web, con el
   aviso de si la cuenta existe y si es de staff.
4. Aprueban, con vencimiento opcional, o rechazan. El operador recibe el resultado por correo.
5. También pueden asignar una cuenta sin pedido previo y revocar en cualquier momento.

Revocar corta las sesiones abiertas de ese operador en esa cuenta en el request siguiente. Hay
límite de pedidos por operador y un solo pedido pendiente por par operador y cuenta.

### 6.3 Entrar y salir

- **Entrar** pide un motivo, crea un registro de acceso y emite una sesión web de la cuenta del
  cliente con `impersonated_by` = operador. Lo hace un endpoint propio, con `createSession` y
  `setSessionCookie` de Better Auth.
- **Duración:** 60 minutos fijos. La actividad no la extiende.
- **Sesión original:** se conserva y su token viaja en una cookie firmada, `httpOnly`. **Salir**
  borra la sesión del cliente y restaura la original. Si la original venció, el operador vuelve
  a iniciar sesión.
- **Tope de sesiones:** las sesiones de este modo no cuentan para el tope de 10 ni desalojan a
  otras.
- **Validación en cada request:** acceso vigente, permiso vigente y registro no cerrado, leídos de
  la base. Si algo falla o no se puede leer, la sesión se rechaza. No se confía en `cookieCache`.
- **Sin anidar:** desde una sesión de este modo no se entra a otra cuenta.

El actor del request sigue siendo el cliente, con sus permisos, su plan y sus límites. La persona
real viaja aparte, en el contexto del request.

### 6.4 Qué se puede hacer

Cada ruta de escritura declara `actAs` en la fábrica de rutas:

- `ALLOW`: se ejecuta.
- `CONFIRM`: exige el header de confirmación; sin él responde 409 y la web muestra el diálogo.
- `DENY`: responde 403 con `reason: 'ACT_AS_FORBIDDEN'`.
- Sin declarar: se comporta como `DENY`, y un guard de CI falla.

| Clase | Operaciones |
|---|---|
| `DENY` | Pagar; cambiar, pausar o cancelar la suscripción; comprar o retirar complementos; canjear códigos |
| `DENY` | Cerrar la cuenta y borrar una ficha |
| `DENY` | Cambiar email, contraseña o métodos de ingreso; ver o cerrar sesiones |
| `DENY` | Conectar o desconectar asistentes de IA, WhatsApp y calendarios externos |
| `DENY` | Aceptar términos o consentimientos; suscribirse al newsletter |
| `DENY` | Escribir reseñas y comentarios como el cliente |
| `DENY` | Declarar, confirmar o rechazar usos de beneficios |
| `CONFIRM` | Publicar y reactivar una ficha |
| `CONFIRM` | Responder consultas y reseñas; aceptar, rechazar o marcar reservas |
| `ALLOW` | Contenido, fotos, videos, precios, carta, eventos, promociones, preguntas, calendario manual, reputación externa y despublicar |
| `ALLOW` | Crear y anular links de vista previa (§6.8) |

El bloqueo vale también para el `SUPER_ADMIN`: puede **entrar** a todo, pero estas operaciones las
hace desde sus propias herramientas.

Better Auth atiende `/api/auth/*` fuera de la fábrica. Para sesiones de este modo sólo responde
`get-session` y `sign-out`, que equivale a salir. Los `GET` con efectos (por ejemplo, el retorno
de OAuth del calendario) se clasifican igual que una escritura.

Publicar desde este modo **sí arranca la prueba gratis** del cliente cuando corresponde. El
diálogo lo dice antes. Esto cierra la pregunta que `NUCLEO/08` §3 había dejado para este diseño.

### 6.5 Registro

**Toda escritura protegida de la web queda registrada**, la haga el dueño o un operador:

- Quién lo hizo, en qué cuenta, qué ruta, qué recurso, qué campos (sólo nombres), resultado y
  fecha.
- **Nunca** los valores ni el cuerpo del request.
- Escritura del dueño: el registro no demora ni frena la operación.
- Escritura en este modo: se registra **antes** de ejecutar, y el resultado después. Si el primer
  registro falla, la operación no se ejecuta.

En `domain_event`, una edición hecha en este modo lleva `actor_id` = operador y un `actor_type`
nuevo, `delegate`. No usa `owner`, porque el cliente no lo hizo, ni `admin`, porque el operador
puede no serlo.

Se corrige además el hueco de §5.3: la edición ajena por acción 15 desde la web pasa a dejar su
evento.

### 6.6 Qué ve el cliente

En su cuenta, una sección «Accesos de soporte» muestra fecha, duración y qué partes se tocaron.
No muestra el nombre del operador ni el motivo. Se reutiliza el criterio del aviso de ediciones de
soporte.

### 6.7 Crear la cuenta de un cliente

**No se marca el email como verificado y nadie elige una contraseña por el cliente.** El operador
prepara todo con la cuenta sin reclamar, y el cliente la reclama desde un link que llega a su
email. Abrir ese link es la verificación.

1. El operador carga email, nombre y una declaración de que el cliente lo pidió.
2. Se crea la cuenta sin contraseña, con email sin verificar y estado «sin reclamar». No sale el
   correo de verificación común.
3. El operador queda habilitado en esa cuenta y entra con el flujo de §6.3.
4. Prepara la ficha **en borrador**. Mientras la cuenta esté sin reclamar no se publica, no se
   responde a terceros y no arranca ninguna prueba.
5. Toca «Avisar al cliente» y elige qué fichas se publican al reclamar. Sólo puede elegir fichas
   completas. Sale un correo que dice quién creó la cuenta (Hospeda), qué se preparó y qué hacer si
   no lo pidió.
6. El cliente abre el link. En una sola pantalla ve la vista previa de cada ficha, elige su
   contraseña y acepta los términos con el botón **«Aceptar y publicar mi ficha»**.
7. El email queda verificado, la cuenta reclamada, la sesión iniciada y **la ficha publicada**. No
   hay más pasos.

Reglas:

- **Link:** de un solo uso, vence a los 14 días y se guarda sólo su hash. Reenviarlo invalida el
  anterior. El token viaja en el fragmento (`/{lang}/cuenta/reclamar/#t=…`), así no llega a ningún
  registro ni a la analítica. Abrir la página no consume el token; lo consume el envío del formulario, porque los
  antivirus de correo abren links.
- **Email ya registrado:** no se crea nada; se ofrece pedir acceso.
- **Email mal escrito:** se puede corregir mientras la cuenta esté sin reclamar. Invalida el link.
- **«Yo no lo pedí»:** el correo trae un link (`/{lang}/cuenta/cancelar/#t=…`) que, después de
  confirmarlo en la página, cancela la cuenta y borra lo preparado.
- **Otras formas de probar el email:** recuperar la contraseña o entrar con Google con ese email
  también tiene que terminar en una cuenta reclamada, con los términos aceptados. Mientras esté sin
  reclamar no se abre ninguna sesión ni se guarda ninguna credencial: esos intentos mandan el link de
  reclamo. `users.claimed_at` es la constancia de la aceptación.
- **Sin reclamar:** a los 30 días sale un recordatorio y a los 60 se elimina la cuenta con sus
  borradores.
- **Al reclamarse:** el acceso del operador **sigue activo**. La pantalla de reclamo lo dice antes de
  aceptar, y el cliente puede quitarlo desde «Accesos de soporte» (OQ-3).

#### Publicación al reclamar

- La pantalla avisa que las fichas se publican y que, si corresponde, arranca la prueba gratis, con
  su duración leída del catálogo. No se guarda ningún medio de pago.
- Usa el mismo servicio que el botón «Publicar», con el cliente como actor. No saltea controles: se
  vuelven a evaluar en ese momento.
- Corre después de confirmar el reclamo. Si una ficha no se puede publicar, la cuenta queda reclamada
  igual, las demás se publican y el cliente ve el motivo con un botón para resolverlo. El operador
  recibe un aviso.
- Es idempotente: un doble envío no publica dos veces ni arranca dos pruebas. Si el proceso se corta
  entre el reclamo y la publicación, se completa solo al siguiente ingreso del cliente.
- Vale para todas las formas de reclamar, incluidas Google y recuperar la contraseña, siempre después
  de la pantalla de términos.
- Se registra con el cliente como quien publicó, y con el operador como quien la preparó.

El paso de estado de la persona rechaza a un email sin verificar. Se exceptúa sólo la combinación
sesión de este modo + cuenta sin reclamar + operación permitida.

**Por qué no la contraseña temporal:** otra persona la conoce, suele viajar por WhatsApp y, si el
email está mal escrito, la cuenta queda verificada a nombre de un desconocido. Con el link, un
email equivocado nunca se activa por error.

### 6.8 Vista previa por link

Sirve para que el cliente dé el OK a los datos. Es independiente de lo demás: funciona con cualquier
ficha sin publicar de alojamiento, comer y salir o experiencia.

- **Quién lo crea:** quien puede editar la ficha, o sea el dueño o un operador que entró en su cuenta.
  Desde el editor: «Copiar link de vista previa».
- **Qué se ve:** la ficha con el mismo diseño que tendría publicada y los datos guardados al momento de
  abrirla. Si el dueño todavía no arrancó su prueba gratis, se muestra con lo que la prueba le va a dar
  al publicar. Arriba, una franja fija: «Vista previa. Esta ficha todavía no está publicada».
- **Quién lo ve:** cualquiera que tenga el link, sin cuenta. Es sólo lectura.
- **Qué no funciona:** consultas, reservas, chat, reseñas, favoritos y alertas se muestran
  desactivados. No suma visitas ni estadísticas.
- **Vencimiento:** 14 días. Se puede anular antes, y crear uno nuevo anula el anterior.
- **Al publicarse la ficha,** el link lleva a la ficha pública. Si se borra o se modera, responde 404.
- **Privacidad:** no se indexa (`noindex, nofollow`), no entra al sitemap ni a las versiones Markdown,
  no se cachea (`private, no-store`) y no manda el link a otros sitios (`Referrer-Policy: no-referrer`).
  Muestra los mismos campos que la ficha pública, nunca notas ni datos internos.

La vista previa **es** la página pública, no una copia: la ruta valida el link, guarda la ficha en la
request y reescribe (`Astro.rewrite`) a la página de detalle real, que la lee de ahí en lugar de
pedirla a la API pública. No hay dos diseños que se puedan ir separando ni hace falta extraer el
cuerpo de las tres páginas. Los controles desactivados van con `inert` y, mientras se muestra una
vista previa, el navegador rechaza cualquier pedido que no sea de lectura.

La dirección termina en `/preview/` para que las reglas de caché de Cloudflare la puedan excluir
(`infra/cloudflare/rules/cache-rules.md`).

## 7. Data model / contracts

Migraciones estructurales; los nombres se ajustan al generar.

- **`account_access_grant`**: `grantee_user_id`, `subject_user_id` (nulo si el email no existe),
  `requested_email`, `origin` (`REQUESTED`, `ASSIGNED`, `CREATED`), `status` (`PENDING`,
  `APPROVED`, `REJECTED`, `REVOKED`), `reason`, `decided_by`, `decided_at`, `expires_at`. Un único
  pedido `PENDING` por operador y email.
- **`account_access_session`**: `session_id`, `operator_session_id` (la sesión propia del
  operador: si se cierra, la estadía termina), `actor_user_id`, `subject_user_id`, `grant_id`
  (nulo con `ACCOUNT_ACT_AS_MANAGE`), `reason`, `started_at`, `expires_at`, `ended_at`,
  `end_reason`.
- **`account_claim_invite`**: `user_id`, `token_hash`, `created_by`, `expires_at`, `consumed_at`,
  `cancelled_at`.
- **`account_claim_listing`**: `user_id` (no la invitación, así reenviarla no pierde la elección), `vertical`, `listing_id`, `published_at`,
  `failure_reason`. Son las fichas a publicar al reclamar.
- **`listing_preview_link`**: `entity_type`, `entity_id`, `token_digest`, `issued_by_id`, `issued_at`,
  `expires_at`, `revoked_at`. Una sola fila por ficha, así que hay un solo link vigente.
- **`users`**: `provisioned_at`, `provisioned_by_id` y `claimed_at`. Sin reclamar es `provisioned_at` con
  valor y `claimed_at` nulo; las cuentas actuales no cambian. Se mira la fecha y no el operador porque
  borrar al operador vacía su columna y dejaría la cuenta como reclamada.
- **`audit_log_entries`**: `subject_id` y `access_session_id`, con índice por sujeto y fecha.
- **`domain_event`**: valor `delegate` en el CHECK de `actor_type`.
- **Seed (dual-write)**: los permisos nuevos para `SUPER_ADMIN`, en el baseline y en una
  data-migration.

Endpoints, todos en `/api/v1/protected/account-access`:

| Método y ruta | Permiso |
|---|---|
| `POST /requests`, `GET /mine` | `ACCOUNT_ACT_AS` |
| `GET /requests`, `POST /requests/{id}/approve`, `POST /requests/{id}/reject` | `ACCOUNT_ACT_AS_MANAGE` |
| `POST /grants`, `DELETE /grants/{id}` | `ACCOUNT_ACT_AS_MANAGE` |
| `POST /sessions` | `ACCOUNT_ACT_AS` o `ACCOUNT_ACT_AS_MANAGE` |
| `POST /api/v1/public/auth/act-as/exit` (fuera de ese prefijo) | Público: tiene que andar también cuando la estadía ya venció. Lo autoriza la cookie firmada con la sesión del operador |
| `POST /accounts`, `POST /accounts/{id}/invite`, `PATCH /accounts/{id}/email` | `ACCOUNT_ACT_AS_CREATE` |
| `GET /history`, `DELETE /history/grants/{id}` | El cliente, sobre su cuenta |

La vista previa agrega `GET` (estado, nunca el link), `POST` y `DELETE /{id}/preview-link` en las rutas protegidas de cada ficha, con el
mismo control que editarla.

Públicos, con el token en el cuerpo y límite de intentos: `POST /api/v1/public/account-claim`,
`POST /api/v1/public/account-claim/view`, `POST /api/v1/public/account-claim/reject` y
`POST /api/v1/public/listing-preview/view`.

`/auth/me` suma `actingAs` (nulo, o cuenta y vencimiento). Los errores siguen
`apps/api/docs/error-contract.md`: un acceso ajeno o inexistente responde 404.

## 8. UX / UI behavior

- **Mi cuenta → Cuentas de clientes** (sólo con permiso): cuentas habilitadas, pedidos propios,
  «Pedir acceso» y «Crear cuenta».
- Con `ACCOUNT_ACT_AS_MANAGE`, la misma página suma pedidos pendientes, accesos vigentes y entrada
  por email a cualquier cuenta.
- **Aviso fijo** en todas las páginas: «Estás en la cuenta de X · quedan 42 min · Salir». No se
  puede cerrar. Es una isla de cliente que lee `/auth/me`, porque las páginas no pueden leer la
  sesión.
- Al entrar y al salir se limpia el snapshot de `/auth/me` y se recarga la página. Si otra pestaña
  quedó con la cuenta anterior, la detecta al volver a tener foco y recarga.
- La vista previa es `/{lang}/{alojamientos|comer-y-salir|experiencias}/{slug}/preview/?t={token}`.
  No lee la sesión.
- Lo bloqueado se muestra deshabilitado con el motivo. El bloqueo real está en la API.
- Textos en es, en y pt desde `@repo/i18n`. Estilos con CSS Modules.
- Las sesiones de este modo no generan eventos de analítica a nombre del cliente.

## 9. Acceptance criteria

### Permisos y acceso

- AC-1 Con `ACCOUNT_ACT_AS` y sin acceso vigente, entrar a una cuenta existente o inexistente
  responde el mismo 404.
- AC-2 Un usuario sin ningún rol de staff, con el permiso y un acceso vigente, puede entrar.
- AC-3 `SUPER_ADMIN` entra a cualquier cuenta activa, incluida una de staff y otro `SUPER_ADMIN`.
- AC-4 Sin `ACCOUNT_ACT_AS_MANAGE`, entrar a una cuenta de staff se rechaza aunque tenga acceso
  aprobado. Si la cuenta pasa a ser de staff con la sesión abierta, el request siguiente se
  rechaza.
- AC-5 `ACCOUNT_ACT_AS_MANAGE` no se puede asignar a un rol ni a un usuario.
- AC-6 Pedir acceso responde igual exista o no el email.
- AC-7 Revocar el acceso o el permiso corta la sesión en el request siguiente, aun con la cookie
  cache vigente.

### Sesión

- AC-8 La sesión vence a los 60 minutos aunque haya actividad.
- AC-9 Salir borra la sesión del cliente y restaura la del operador.
- AC-10 Con 10 sesiones del cliente, entrar no elimina ninguna.
- AC-11 Desde una sesión de este modo no se puede abrir otra.
- AC-12 El aviso aparece en páginas públicas y de Mi cuenta mientras dure la sesión.

### Operaciones

- AC-13 Cada operación `DENY` de §6.4 responde 403 `ACT_AS_FORBIDDEN` y no cambia nada, también para
  `SUPER_ADMIN`.
- AC-14 Una operación `CONFIRM` sin confirmación responde 409 y no cambia nada.
- AC-15 Una ruta de escritura sin `actAs` responde 403 en este modo, y el guard de CI falla y la
  nombra.
- AC-16 En este modo, `/api/auth/*` sólo atiende `get-session` y `sign-out`.
- AC-17 Los límites y funciones aplicados son los del plan del cliente.

### Registro

- AC-18 Una edición del dueño y otra del operador sobre la misma ficha quedan registradas con
  personas distintas y la misma cuenta afectada.
- AC-19 Ningún registro contiene valores de campos ni el cuerpo del request.
- AC-20 Si no se puede registrar el inicio de una escritura en este modo, la escritura no ocurre.
- AC-21 Una edición por acción 15 desde la web deja su evento en `domain_event`.
- AC-22 El cliente ve los accesos a su cuenta sin el nombre del operador ni el motivo.

### Creación de cuentas

- AC-23 La cuenta creada queda sin contraseña, sin verificar y sin reclamar, y no sale el correo de
  verificación común.
- AC-24 Con la cuenta sin reclamar, publicar se rechaza y no arranca ninguna prueba.
- AC-25 Abrir el link sin enviar el formulario no lo consume. Enviarlo dos veces reclama una vez.
- AC-26 Un link vencido, usado, reemplazado o cancelado responde el mismo error.
- AC-27 Al reclamar, el email queda verificado, la contraseña es la elegida por el cliente y el
  acceso del operador sigue vigente.
- AC-28 Crear con un email ya registrado no modifica esa cuenta.
- AC-29 Recuperar contraseña o entrar con Google sobre una cuenta sin reclamar termina en una
  cuenta reclamada con términos aceptados, o se rechaza. Nunca en un estado intermedio.
- AC-30 Aceptar en la pantalla de reclamo deja publicadas las fichas elegidas, sin otra acción del
  cliente, y arranca una sola prueba.
- AC-31 Si una ficha no se puede publicar, la cuenta queda reclamada, las demás se publican y el
  cliente ve el motivo.
- AC-32 No se puede elegir una ficha incompleta para publicar al reclamar.
- AC-33 Si el proceso se corta después del reclamo, el siguiente ingreso completa la publicación.
- AC-34 El cliente puede quitar el acceso del operador, y se corta en el request siguiente.

### Vista previa

- AC-35 Con un link vigente, una persona sin cuenta ve la ficha en borrador de las tres verticales.
- AC-36 Un link vencido, anulado, reemplazado o inexistente responde el mismo 404.
- AC-37 La respuesta lleva `private, no-store`, `noindex, nofollow` y `no-referrer`, y ningún
  `Cache-Tag`.
- AC-38 La ficha sin publicar sigue respondiendo 404 en su dirección pública aunque tenga link.
- AC-39 Desde la vista previa no se puede enviar una consulta, reserva ni reseña, y no se suman
  visitas.
- AC-40 La respuesta no contiene campos que la ficha pública no expone.
- AC-41 Publicada la ficha, el link redirige a su dirección pública.

## 10. Risks

- R-1 **Escalada de privilegios.** Es lo más grave. Mitigación: la regla de staff se evalúa en cada
  request, todo falla cerrado y el PR de sesiones lleva revisión de seguridad aparte.
- R-2 **Una ruta mal clasificada.** El guard detecta que falta declarar, no que la clase esté mal.
  Mitigación: AC-13 prueba cada operación prohibida por su nombre.
- R-3 **Datos personales de terceros.** El operador lee consultas y reservas de otras personas.
  Mitigación: acceso por cuenta, vencimiento, motivo y registro.
- R-4 **Cuentas creadas sin consentimiento.** Mitigación: declaración del operador, link «Yo no lo
  pedí», límite de creación y borrado a los 60 días.
- R-5 **Volumen del registro**, al anotar todas las escrituras. Mitigación: sólo nombres de campos y
  retención definida (OQ-2).
- R-6 **Dos pestañas con cuentas distintas.** El operador puede creer que está en la suya.
  Mitigación: aviso fijo y recarga al volver el foco.
- R-7 **Publicar sin que el cliente haya mirado.** El botón dice que publica y la vista previa está en
  la misma pantalla. Puede despublicar cuando quiera.
- R-8 **Acceso que nadie recuerda.** El acceso del operador queda activo sin límite. Mitigación: el
  cliente lo ve y lo quita, y el `SUPER_ADMIN` lista los accesos vigentes.
- R-9 **Regresión en las fichas públicas,** porque la vista previa se dibuja con las mismas páginas.
  Mitigación: fuera de una vista previa no cambian su HTML ni sus cabeceras, y smoke de las tres
  verticales.

## 11. Open questions

Cada una lleva la opción que se implementa si el owner no dice otra cosa.

- OQ-1 ¿Las ediciones de un operador cuentan como actividad del dueño para no archivar la ficha?
  **Por defecto no**, igual que hoy con soporte. Consecuencia: una ficha mantenida sólo por un
  operador puede archivarse por inactividad.
- OQ-2 ¿Cuánto se guarda el registro? **Por defecto 12 meses.**
- OQ-3 ¿El cliente puede quitar el acceso del operador? **Por defecto sí.**
- OQ-4 ¿La vista previa lleva un botón «Está todo bien» que avise al operador? **Por defecto no**: el
  OK llega por donde ya hablan, y en una cuenta sin reclamar el OK es aceptar y publicar.

Resueltas por el owner el 2026-12-23: la ficha se publica sola al reclamar, y el acceso del operador
sigue activo después del reclamo.

A verificar en la implementación, no son decisiones:

- Qué hace Better Auth 1.7.25 al vincular Google o recuperar contraseña sobre un usuario sin
  verificar y sin contraseña (AC-29).
- Dónde se registra hoy la aceptación de términos. Una búsqueda por nombre no encontró columna.

## 12. Implementation notes

Orden de entrega. Del 1 al 5, cada PR es inerte sin el siguiente: nadie puede entrar antes de que existan los
bloqueos y el registro.

1. **Base:** permisos, tablas, seed y actualización de DEC-AUTH-003.
2. **Clasificación:** `actAs` en la fábrica, clasificación de las rutas y guard. Medido el
   2026-12-23: 216 archivos de rutas protegidas con escritura.
3. **Registro:** auditoría de escrituras, `delegate` y arreglo de la acción 15.
4. **Accesos y sesión:** pedidos, asignación, entrar, salir y validación por request.
5. **Web:** página de cuentas, aviso fijo, confirmaciones e historial del cliente.
6. **Vista previa por link.** No depende de los demás: sale primero.
7. **Creación y reclamo de cuentas,** con publicación automática. Usa la vista previa.

- `auditMiddleware` no se monta como está: guarda el cuerpo y no conoce al sujeto.
- Smoke: `status-needs-smoke-local` y `status-needs-smoke-staging`. Staging por cookies entre
  subdominios, Cloudflare y correos reales. Como toca suscripciones y pagos (bloqueándolos),
  corresponde la parte aplicable de `docs/billing/smoke-checklist.md`.
- `users.must_change_password` no se usa en este flujo: el cliente elige su contraseña al reclamar.
- Sin variables de entorno nuevas.
- **Seguimiento fuera de esta spec:** el modal «Create host account» del panel debería usar el
  reclamo de §6.7 en lugar de la contraseña elegida por el staff.

## 13. Linear

Canonical tracking: HOS-354. Relacionada: HOS-2350 (asistente sobre cuentas ajenas).
