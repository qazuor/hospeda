---
title: "WhatsApp assistant: number already linked to another account, say it clearly and let an admin review it"
linear: HOS-2939
statusSource: linear
created: 2026-12-08
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
  - admin
  - web
  - db
relatedTo:
  - HOS-2921
  - HOS-2930
  - HOS-2185
---

# Número ya vinculado: decirlo claro y pedir revisión a un admin

## 1. Resumen

Un número de WhatsApp sólo puede estar vinculado a una cuenta. Eso ya se
cumple. El problema es lo que ve la persona: ante **cualquier** conflicto el bot
manda el mismo texto genérico, y si el número quedó en una cuenta que no
controla (número reciclado, cuenta vieja o ajena) no tiene salida.

Esta spec hace tres cosas:

1. Un mensaje distinto según el conflicto (número o cuenta).
2. Cuando el conflicto es del **número**, un botón en el bot para **pedir
   revisión**. Nunca se dice a qué cuenta está vinculado.
3. Una pantalla en el admin donde un admin ve el pedido y puede **revocar** el
   vínculo viejo. Queda auditado (quién, cuándo, por qué) y la persona recibe
   el aviso de que ya puede volver a vincular.

## 2. Problema

Hospeda ya distingue los dos casos pero lo tira a la basura al responder.

- `bindFromInbound` (`apps/api/src/whatsapp/linking/link-service.ts:178`) chequea
  el número **antes** de consumir el código (`:194`, `findActiveByPhone` →
  `{ status: 'conflict', conflictsOn: 'phone' }`). Un segundo camino cubre la
  carrera: `createActive` lanza `LINK_CONFLICT` y el servicio devuelve
  `conflictsOn: 'user' | 'phone'` (`:200-205`; el modelo lo deriva del nombre
  del índice en `whatsapp-link.model.ts:112`).
- El puerto de vinculación descarta ese dato: `case 'conflict'` siempre manda
  `WHATSAPP_COPY.linkConflict` (`apps/api/src/whatsapp/linking/linking-port.ts:123-129`),
  cuyo texto es único (`apps/api/src/whatsapp/copy.ts:26-27`): «tu cuenta o este
  número ya están vinculados. Si querés cambiarlo, desvinculá primero desde tu
  panel».
- Si el número está en otra cuenta, desvincular «desde tu panel» no sirve: el
  panel desvincula sólo **el vínculo del usuario logueado**
  (`DELETE /api/v1/protected/whatsapp-assistant/link`,
  `apps/api/src/routes/whatsapp-assistant/protected/unlink.ts:44`, que llama a
  `unlinkPhone({ userId })`). No hay ninguna ruta de admin que revoque un
  vínculo (`apps/api/src/routes/whatsapp-assistant/admin/` sólo tiene
  `cost-report.ts`).
- Evidencia: en el smoke de HOS-2930 (staging, 08/12) hubo que desvincular a
  mano desde la sesión de superadmin para mover el número del dueño a C3.

## 3. Estado actual (verificado contra `origin/staging`, 2026-12-08)

- **Índices** (`packages/db/src/schemas/whatsapp/whatsapp-link.dbschema.ts:26-31`):
  `whatsapp_link_active_user_unique` y `whatsapp_link_active_phone_unique`, los
  dos **parciales** (`revoked_at IS NULL`). Revocar es poner `revoked_at`; la
  fila queda como historial (`:8-11`). La tabla **no** guarda quién ni por qué
  revocó: sólo `id, user_id, phone_e164, linked_at, revoked_at`.
- **Revocar hoy**: `WhatsappLinkModel.revoke({ userId })`
  (`packages/db/src/models/whatsapp/whatsapp-link.model.ts:127`), por **usuario**,
  no por número ni por id de vínculo.
- **Límite de intentos**: `reserve` cuenta un intento por código probado, 5 por
  hora y por número (`link-attempts.ts:20-23`), **antes** del chequeo del número.
  Pasado el tope, el puerto manda una sola respuesta por ventana de 1 h
  (`capWindow`, `linking-port.ts:130-139`).
- **Botones**: ya existen en la capa de salida.
  `sendReplyButtons` (`apps/api/src/whatsapp/channel/whatsapp-client.ts:107`, hasta
  3 botones) y `OutboundContent` con `type: 'buttons'`
  (`apps/api/src/whatsapp/channel/outbound-sender.ts:56-62`, `:242-243`). Los usa
  la confirmación de escrituras (`copy.ts:32-34`, «Enviar» / «Cancelar»).
- **Entrada de botones**: el webhook guarda el toque como fila `interactive` con
  `buttonPayload` (`channel/ingest.ts:101-107`). El procesador lo considera
  legible (`processing/inbound-processor.ts:140`) y lo pasa **primero** al
  puerto de vinculación (`:161`). Hoy el puerto trata a un remitente sin vínculo
  que no manda código como «sin vincular» (`linking-port.ts:187-188`), es decir,
  contestaría el aviso de vincular a un toque de botón. Hace falta una rama
  nueva.
- **Ventana de 24 h**: el envío de texto libre se rechaza fuera de las 24 h del
  último mensaje del usuario (`outbound-sender.ts:41-42`, `:203`). No hay envío
  de templates en esa capa.
- **Admin**: `GET /api/v1/admin/whatsapp-assistant/cost-report` está gateada por
  `AI_SETTINGS_MANAGE` (`admin/cost-report.ts:44`), permiso **sólo SUPER_ADMIN**
  (`packages/schemas/src/enums/permission.enum.ts:900`). No hay permiso propio
  del asistente de WhatsApp.
- **Precedente de «pedido del dueño + resolución del admin»**: HOS-2192
  (excepción de ubicación). El dueño pide por una ruta protegida sin permiso (se
  autoriza por propiedad de la fila), el admin aprueba o rechaza con un permiso
  propio, un pedido ya resuelto responde 409, y cada paso se agrega a una tabla
  de eventos (`apps/api/docs/error-contract.md:85`,
  `packages/db/src/schemas/listing/location-exception.dbschema.ts`).
- **Precedente de auditoría append-only**: `ai_credential_audit`
  (`packages/db/src/schemas/ai/ai_credential_audit.dbschema.ts`) y
  `user_role_audit` (`packages/db/src/schemas/user/user_role_audit.dbschema.ts`):
  filas inmutables, `actor` con `ON DELETE SET NULL`, motivo en `reason`.
- **Contrato de errores** (`apps/api/docs/error-contract.md:17`, `:45-46`): lo que
  es de otro responde **404, nunca 403**, para no confirmar que el id existe; el
  orden es auth 401, permiso 403, forma 400, existencia 404, reglas 409.
- **HOS-2921** (spec hermana, en revisión) reemplaza la ventana de 24 h del aviso
  «sin vincular» por un freno compartido de 10 min por número
  (`createFixedReplyBrake`). Esta spec **no** usa ese freno para el aviso de
  conflicto (ver 6.2) y toca el mismo `linking-port.ts`: las dos specs deben
  mergearse en orden o resolver el conflicto de archivo a mano.

## 4. Objetivos

- G-1: El conflicto por **número** y el conflicto por **cuenta** reciben textos
  distintos, cada uno con su salida.
- G-2: Con conflicto por número, la persona puede **pedir revisión con un
  toque**, sin salir de WhatsApp.
- G-3: Ninguna respuesta del bot, del panel ni de la API revela **a qué cuenta**
  está vinculado el número, ni su nombre, mail, id o fecha.
- G-4: Un admin ve los pedidos pendientes y puede **revocar el vínculo viejo** o
  **rechazar** el pedido, siempre con un motivo.
- G-5: La revocación y el rechazo quedan **auditados** (quién, cuándo, por qué,
  qué vínculo) en filas que no se editan.
- G-6: Al resolver, la persona recibe el aviso de que ya puede volver a
  vincular (o de que el pedido no prosperó).
- G-7: El mecanismo no se puede usar para tirar vínculos ajenos ni para llenar
  la cola de admin.

## 5. Fuera de alcance

- NG-1: Revocar sin pedido. El admin sólo revoca desde un pedido (la revocación
  suelta por cuenta ya la hace el usuario desde su panel).
- NG-2: Verificar la identidad de la persona más allá de lo que Meta ya prueba:
  que el mensaje sale de ese número. La decisión de revocar es del admin.
- NG-3: Mover el vínculo automáticamente (revocar y vincular de una). La persona
  vuelve a vincular con un código nuevo.
- NG-4: Cambiar el flujo de conflicto **por cuenta**, salvo el texto.
- NG-5: Traducir el copy del bot a en/pt (precedente de HOS-2185 §8: el copy del
  bot vive en español en `copy.ts`).
- NG-6: Templates de Meta. Todo sale como texto libre dentro de la ventana de
  24 h (ver D-5 para lo que pasa fuera de ella).
- NG-7: Un panel de pedidos para el usuario con listado histórico.

## 6. Diseño propuesto

### 6.1 Textos distintos por conflicto

`copy.ts` reemplaza `linkConflict` por dos textos (el copy final lo ajusta el
owner en la revisión del PR):

- **Conflicto de número** (`linkPhoneConflict`): «Este número ya está vinculado a
  otra cuenta de Hospeda, así que no pude vincularlo. Si creés que es un error
  (por ejemplo, es un número que usabas antes), podés pedir que lo revise
  alguien del equipo. No te voy a poder decir a qué cuenta está vinculado.» con
  un botón **«Pedir revisión»** (14 caracteres, bajo el límite de 20 de Meta).
- **Conflicto de cuenta** (`linkUserConflict`): el texto actual, sin cambios de
  fondo: «Tu cuenta ya tiene un número vinculado. Si querés cambiarlo,
  desvinculá primero desde tu panel de Hospeda.»

`linking-port.ts` pasa `result.conflictsOn` al copy. El conflicto del camino
`createActive` (carrera) usa el mismo mapeo.

**Qué revela y qué no.** El conflicto de número dice «este número ya está
vinculado a otra cuenta». Es un dato que la persona ya puede inferir y que sólo
recibe quien **controla el número** (Meta prueba el remitente) **y** mandó un
código con forma válida. No dice cuál cuenta, ni si es la suya de otro mail. El
caso «tu número y tu cuenta ya están juntos» no es un conflicto: ese remitente
tiene vínculo activo y el puerto lo deja pasar a la conversación
(`linking-port.ts:180`).

> Conflicto doble (la cuenta tiene un vínculo **y** el número está en otra):
> `bindFromInbound` chequea el número primero (`:194`), así que gana «número».
> Se mantiene.

### 6.2 El botón y el pedido

- La respuesta del conflicto de número se manda como **mensaje de botones**
  (`type: 'buttons'`, id del botón `wa_link_review:request`, título «Pedir
  revisión»). Si el envío de botones falla, se manda el texto sin botón (el
  texto ya dice que existe la opción; ver D-1 por el panel).
- **No usa el freno de 10 min de HOS-2921.** La respuesta de conflicto contesta
  a un código que la persona acaba de mandar y ya está acotada por el tope de 5
  intentos por hora (`link-attempts.ts:20`). El pedido tampoco usa el freno:
  tiene su propia regla de unicidad (6.3).
- **Toque del botón**: el puerto de vinculación detecta
  `inbound.type === 'interactive'` con `buttonPayload === 'wa_link_review:request'`
  **antes** de `handleUnlinked` (`linking-port.ts:187-188`) y llama a
  `requestLinkReview({ phoneE164, inboundId, now })`:
  1. Normaliza el número (el mismo `normalizeWhatsAppPhone`).
  2. **Revalida en el servidor**: si el número **ya no** tiene vínculo activo
     (se liberó mientras tanto), no crea nada y responde «Este número ya está
     libre: mandame un código nuevo desde tu panel».
  3. Si ya hay un pedido **pendiente** de ese número: no crea otro y responde
     lo mismo que si lo hubiera creado.
  4. Si superó el tope de pedidos (6.5): responde lo mismo, sin crear.
  5. Si no: crea el pedido `PENDING` y responde «Listo, avisé al equipo. Te
     escribimos por acá cuando lo revisen.» con el aviso de que puede tardar.
- **El payload no lleva datos.** Nadie puede armar un toque para otro número:
  el pedido se crea siempre para el **remitente** de ese mensaje, que Meta ya
  firmó.
- Un toque del mismo botón de un mensaje viejo hace lo mismo que uno nuevo; no
  hay estado en el botón.

### 6.3 Pedido de revisión (tabla nueva)

`whatsapp_link_review_request`, singular, estructural (carril de migraciones,
`pnpm db:generate`, siguiente número libre después de `0278`):

| Columna | Detalle |
|---|---|
| `id` | uuid |
| `phone_e164` | `varchar(20)` not null. El número que **pide** |
| `status` | `varchar`, `CHECK` cerrado: `PENDING`, `REVOKED`, `REJECTED`, `SUPERSEDED` |
| `requested_at` | timestamptz, default now |
| `requested_inbound_id` | uuid sin FK (los entrantes se purgan, `whatsapp-message-retention.job.ts`) |
| `requester_user_id` | uuid nullable, FK a `users` `ON DELETE SET NULL`. Ver D-6 |
| `target_link_id` | uuid nullable, FK a `whatsapp_link`. El vínculo que había al pedir |
| `resolved_at`, `resolved_by` | timestamptz / uuid nullable (FK a `users`, `SET NULL`) |
| `resolution_reason` | text nullable. **Obligatorio** al resolver (CHECK) |
| `requester_notified_at` | timestamptz nullable |

- Índice único parcial `whatsapp_link_review_pending_phone_unique` sobre
  `phone_e164` `WHERE status = 'PENDING'`: un solo pedido abierto por número. El
  segundo toque no rompe: 6.2 paso 3 lo absorbe.
- Una fila resuelta **no se edita** (sólo se completa `requester_notified_at`).
  Es la auditoría del pedido.
- `SUPERSEDED`: el vínculo viejo se revocó por otro camino (el dueño lo
  desvinculó desde su panel). Lo marca la revocación de usuario (6.4) o el
  listado del admin al leerlo; no pide acción.

### 6.4 Revocar (modelo y servicio)

`whatsapp_link` gana, en la **misma** migración:

- `revoked_by uuid null` (FK `users`, `SET NULL`),
- `revoked_reason text null`,
- `revoked_kind varchar null` con `CHECK` (`USER`, `ADMIN`).

Las filas históricas quedan en `NULL` (no hay backfill: no se sabe quién
revocó). `unlinkPhone` (usuario) pasa a escribir `revoked_kind = 'USER'`,
`revoked_by = userId`.

Nuevo `WhatsappLinkModel.revokeById({ linkId, revokedBy, reason, now, tx })`:
`UPDATE ... WHERE id = :id AND revoked_at IS NULL`. Devuelve `null` si ya estaba
revocado.

Servicio `resolveLinkReview` (`apps/api/src/whatsapp/linking/link-review.ts`, en
una **transacción**):

1. Lee el pedido `FOR UPDATE`; si no es `PENDING` → 409.
2. `revoke`: toma el vínculo activo **actual** del número (no confía en
   `target_link_id`, por si cambió), lo revoca con `revoked_kind = 'ADMIN'`,
   `revoked_by`, `reason`.
3. Marca el pedido `REVOKED` con `resolved_by`, `resolved_at`, `reason`.
4. Fuera de la transacción: avisos (6.6) y log de auditoría (6.7). Un aviso que
   falla no deshace la revocación.

`reject` es el mismo servicio sin el paso 2 (`REJECTED`, motivo obligatorio).

### 6.5 Protección contra abuso

La amenaza real no es adivinar la cuenta (no se revela), sino **(a)** usar el
botón para llenar la cola o **(b)** que un admin revoque un vínculo legítimo
por un pedido engañoso. Medidas:

- **Sólo el remitente firmado**: el pedido se crea para el número que escribió
  (6.2). No se puede pedir revisión de un número ajeno.
- **Sólo si hay conflicto real**: se revalida en el servidor (6.2 paso 2).
- **Un pedido abierto por número** (índice único parcial, 6.3).
- **Tope por número**: como mucho **3 pedidos por número cada 30 días**
  (contados en la tabla, incluidos los resueltos) y, después de un `REJECTED`,
  **7 días** sin poder pedir de nuevo. Ambos por constantes del módulo; son
  reglas del canal, no valores comerciales.
- **Los intentos de código siguen contando**: el tope de 5 por hora sigue
  vigente y es lo que acota el botón, que sólo aparece tras un intento.
- **No hay oráculo**: 6.2 pasos 3 y 4 responden igual que el alta. La respuesta
  del bot nunca contiene datos de la cuenta, y la API protegida (D-1, si se
  elige) responde 202 sin importar si el número existe, está libre o ya está
  pedido.
- **Revocar es decisión humana con motivo**: el admin ve, para decidir, el
  número que pide, la antigüedad del vínculo viejo y si la cuenta vieja está
  activa. No hay revocación automática.
- **Rate limit** de las rutas nuevas con `customRateLimit` como el resto.

### 6.6 Avisos

- **A quien pidió**:
  - `REVOKED`: «Ya liberamos este número. Mandame un código nuevo desde tu
    panel de Hospeda (el botón "Vincular") y lo vinculamos.» (`link_review_resolved`).
  - `REJECTED`: «Revisamos tu pedido y por ahora no pudimos liberar este
    número. Si querés, escribinos desde Hospeda.» con el link de contacto. El
    texto **no** explica por qué (el motivo es interno).
  - Canal: ver D-5. La ventana de 24 h (`outbound-sender.ts:41`) es el
    problema: el admin puede resolver días después.
- **Al dueño actual del número**: ver D-2. **No** puede ser por WhatsApp: ese
  número es el que tiene en la mano quien pidió.

Los dos `kind` nuevos se suman a `WHATSAPP_OUTBOUND_KINDS`
(`packages/db/src/schemas/whatsapp/whatsapp-outbound-message.dbschema.ts:8`) y a
su `CHECK`, en la misma migración. `link_review_ack` (acuse del pedido) también.

### 6.7 Auditoría

- Cada resolución es una fila inmutable del pedido (quién, cuándo, motivo,
  vínculo) **más** las columnas `revoked_*` del vínculo. No se crea una tabla de
  eventos aparte: el pedido ya es el evento y evita un tercer lugar donde
  mirar.
- Además, un log de seguridad con `AuditEventType` del logger de auditoría
  (`apps/api/src/utils/audit-logger.ts`), con ids y **sin el número completo**.
- Todo log del flujo lleva ids, nunca el teléfono ni el texto (como el puerto
  de vinculación actual, `linking-port.ts:19`).

### 6.8 Rutas y permisos

Admin (`apps/api/src/routes/whatsapp-assistant/admin/`, `createAdminRoute`,
paginadas con `page` + `pageSize`):

| Ruta | Qué hace | Permiso |
|---|---|---|
| `GET /api/v1/admin/whatsapp-assistant/link-reviews` | Lista pedidos (filtro por estado, por defecto `PENDING`) | `WHATSAPP_LINK_REVIEW_MANAGE` (nuevo, D-4) |
| `GET /api/v1/admin/whatsapp-assistant/link-reviews/:id` | Detalle con el vínculo viejo (cuenta, mail, desde cuándo) | ídem |
| `POST /api/v1/admin/whatsapp-assistant/link-reviews/:id/revoke` | Body `{ reason }` (10 a 500 caracteres) | ídem |
| `POST /api/v1/admin/whatsapp-assistant/link-reviews/:id/reject` | Body `{ reason }` | ídem |

- La autorización es **sólo por `PermissionEnum`**, nunca por rol (regla del
  repo). Orden del contrato: 401, 403, 400 (body), 404 (id inexistente), 409
  (`LINK_REVIEW_NOT_PENDING`, el pedido ya está resuelto).
- No dependen del flag del asistente (como `cost-report`): el admin tiene que
  poder cerrar un pedido aunque el asistente esté apagado.
- Schemas Zod en `@repo/schemas` (`whatsapp-link-review.schema.ts`), fuente de
  verdad de los tipos.
- **Protegida (opcional, D-1)**: `POST /api/v1/protected/whatsapp-assistant/link-review`
  sin cuerpo con número (ver D-1) y `GET .../link-review` con el estado del
  pedido del usuario.

### 6.9 Admin (UI)

- Pantalla nueva «Pedidos de revisión de vínculos» bajo la sección de IA o
  conversaciones (`apps/admin/src/routes/_authed/ai/`), con TanStack Table y
  Query, Tailwind v4, Shadcn, formularios con TanStack Form + Zod.
- Lista: número (completo, sólo para el admin), fecha del pedido, estado,
  antigüedad del vínculo viejo.
- Detalle: el pedido, la cuenta que hoy tiene el número (nombre, mail, estado
  de la cuenta, último acceso al panel si existe), y dos acciones, **Revocar
  vínculo** y **Rechazar**, cada una con diálogo de confirmación y motivo
  obligatorio.
- Todos los textos con `@repo/i18n`.
- La pantalla es de staff: el nombre y mail de la cuenta vieja **no** salen
  hacia ningún otro lado.

### 6.10 Panel del usuario (web)

- Sólo si se elige el panel en D-1. Si no, **no cambia** nada en la web.
- Si se elige: `WhatsAppAssistantSection.client.tsx` muestra, cuando hay un
  pedido pendiente asociado a la cuenta, «Tu pedido de revisión está en curso».

## 7. Modelo de datos y contratos (resumen)

- Migración estructural (carril 1), siguiente número libre:
  - tabla `whatsapp_link_review_request` + índice único parcial + CHECKs;
  - `whatsapp_link` + `revoked_by`, `revoked_reason`, `revoked_kind`;
  - `WHATSAPP_OUTBOUND_KINDS` + `link_review_ack`, `link_review_resolved`,
    `link_review_rejected` (y el `CHECK`).
- Sin datos semilla ni data-migration: no hay catálogo, no aplica la regla de
  dual-write del seed.
- `PermissionEnum` + `WHATSAPP_LINK_REVIEW_MANAGE`. Hace falta la migración de
  `role_permission` si se asigna a un rol existente (D-4).
- `BindFromInboundResult` no cambia; `linking-port.ts` pasa de un `linkConflict`
  a dos textos.
- Env vars: ninguna.

## 8. Historias de usuario

- H-1: Como persona con un número reciclado, quiero que el bot me diga que el
  número está en otra cuenta, para entender qué pasa.
- H-2: Como persona sin acceso a esa cuenta, quiero pedir una revisión con un
  toque, para no quedar bloqueada.
- H-3: Como admin, quiero ver el pedido y la cuenta vieja, para decidir con
  datos.
- H-4: Como admin, quiero revocar con un motivo, para que quede registrado.
- H-5: Como persona, quiero enterarme cuando me liberan el número.
- H-6: Como dueño de Hospeda, quiero que nadie pueda descubrir cuentas ajenas
  ni tumbar vínculos de otros con este flujo.

## 9. Criterios de aceptación

Fakes del modelo, de Redis y del cliente de WhatsApp; reloj inyectado.

**Textos**

- AC-1: Dado un número con vínculo activo, cuando otro remitente manda desde ese
  número un código válido, entonces el bot responde el texto de conflicto de
  **número** con el botón «Pedir revisión», y el código **no** se consume.
- AC-2: Dado un remitente sin vínculo cuyo **usuario** del código ya tiene otro
  número, cuando manda el código, entonces recibe el texto de conflicto de
  **cuenta**, sin botón.
- AC-3: Dado el conflicto de carrera (`createActive` lanza `LINK_CONFLICT` con
  `conflictsOn: 'phone'`), entonces recibe el texto de número; con `'user'`, el
  de cuenta.
- AC-4: Dado cualquier respuesta del bot a un conflicto, entonces el texto no
  contiene el id, nombre, mail ni ninguna parte de la cuenta vinculada.

**Pedido**

- AC-5: Dado el botón tocado con el número aún vinculado, cuando llega el toque,
  entonces se crea **una** fila `PENDING` con ese número y el bot confirma que
  avisó al equipo.
- AC-6: Dado un pedido `PENDING` del número, cuando toca el botón otra vez,
  entonces no se crea otra fila y la respuesta del bot es la misma del alta.
- AC-7: Dado un número que ya no tiene vínculo activo, cuando toca un botón
  viejo, entonces no se crea nada y el bot le dice que ya puede vincular.
- AC-8: Dado un número con 3 pedidos en los últimos 30 días, cuando toca el
  botón, entonces no se crea fila y la respuesta es indistinguible de AC-6.
- AC-9: Dado un pedido `REJECTED` hace menos de 7 días, cuando vuelve a pedir,
  entonces no se crea fila (misma respuesta); pasados los 7 días, sí.
- AC-10: Dado un toque de botón de un remitente **con** vínculo activo, cuando
  llega, entonces el puerto no lo trata (sigue a la conversación) y no crea
  pedido.
- AC-11: Dado un toque de otro botón (por ejemplo «Enviar») de un remitente sin
  vínculo, cuando llega, entonces el comportamiento actual no cambia (aviso de
  «sin vincular»).

**Admin**

- AC-12: Dado un admin sin `WHATSAPP_LINK_REVIEW_MANAGE`, cuando llama a
  cualquiera de las 4 rutas, entonces recibe 403; sin sesión, 401.
- AC-13: Dado un pedido `PENDING` y un admin con el permiso, cuando revoca con
  motivo, entonces el vínculo activo del número queda con `revoked_at`,
  `revoked_by`, `revoked_reason` y `revoked_kind = 'ADMIN'`, y el pedido queda
  `REVOKED` con `resolved_by` y motivo, en una sola transacción.
- AC-14: Dado un motivo vacío o de menos de 10 caracteres, cuando intenta
  revocar o rechazar, entonces recibe 400 y no cambia nada.
- AC-15: Dado un pedido ya resuelto, cuando se vuelve a resolver, entonces 409
  `LINK_REVIEW_NOT_PENDING` y no se revoca nada más.
- AC-16: Dado un id inexistente, entonces 404 `NOT_FOUND`.
- AC-17: Dado que el vínculo viejo ya fue revocado por su dueño, cuando el admin
  abre el pedido, entonces aparece `SUPERSEDED` y las acciones no se ofrecen.
- AC-18: Dada una revocación, cuando se mira el log de auditoría, entonces hay
  una entrada con ids del admin, del pedido y del vínculo y **sin** el número
  completo.

**Aviso y re-vinculación**

- AC-19: Dado un pedido `REVOKED` y la persona dentro de la ventana de 24 h,
  cuando se resuelve, entonces recibe «ya podés vincular» y se completa
  `requester_notified_at`.
- AC-20: Dado el mismo caso fuera de la ventana de 24 h, entonces no se manda
  texto libre (el envío lo rechaza), `requester_notified_at` queda nulo y el
  aviso sale por el canal elegido en D-5.
- AC-21: Dado un pedido `REVOKED`, cuando el número manda un código nuevo
  válido, entonces se vincula.
- AC-22: Dado un pedido `REJECTED`, entonces el aviso no explica el motivo.

**Migración**

- AC-23: Dada una base vacía, cuando corre `pnpm db:migrate`, entonces la tabla,
  el índice único parcial y los CHECK existen; un segundo `PENDING` del mismo
  número falla con violación de unicidad.

## 10. Riesgos

- R-1: **Ingeniería social.** Alguien convence al admin de revocar el vínculo de
  otra persona. Mitigación: el admin ve la cuenta vieja y decide con motivo;
  el aviso al dueño anterior (D-2) y la auditoría dejan rastro. No hay
  automatismo.
- R-2: **Ventana de 24 h.** Si el admin resuelve tarde, no hay forma de
  escribirle por WhatsApp (D-5).
- R-3: **Conflicto de archivo con HOS-2921** sobre `linking-port.ts`. Orden de
  merge o rebase.
- R-4: **El botón se ve de más.** El texto del conflicto de número lo recibe
  cualquier dueño del número que mande un código válido, incluida la persona
  que **legítimamente** quería vincular un número que ya tiene. Es el caso
  buscado.
- R-5: **PII.** El pedido guarda el teléfono completo. Retención: a decidir con
  el job de retención de WhatsApp (propuesta: 12 meses después de resolver).
- R-6: **Tests de HOS-2185 que afirman `linkConflict`.** Se actualizan, no se
  borran.

## 11. Plan de test

- Unit del puerto de vinculación: AC-1 a AC-4, AC-10 y AC-11 (mutación: dejar el
  `conflictsOn` sin usar rompe AC-2; sacar la revalidación del servidor rompe
  AC-7; clave de pedido por usuario en lugar de por número rompe AC-6).
- Unit de `requestLinkReview`: AC-5 a AC-9.
- Unit de `resolveLinkReview`: AC-13 a AC-15, AC-17 (mutación: no tomar el
  `FOR UPDATE` deja pasar doble resolución; no tomar el vínculo **activo
  actual** revoca un `target_link_id` viejo).
- Rutas admin: AC-12, AC-14 a AC-16, AC-18, con la plantilla de los tests de
  rutas de `whatsapp-assistant`.
- Integración con base real (`apps/api/test/integration/whatsapp/`): AC-23 y el
  ciclo completo pedir, revocar, vincular de nuevo (AC-21).
- Guard estático: las rutas del pedido no declaran permiso en la parte protegida
  (si se elige D-1) y las admin declaran `WHATSAPP_LINK_REVIEW_MANAGE`; ningún
  texto del bot en `copy.ts` de este flujo incluye interpolación de datos de
  cuenta.
- Cobertura mínima 90 %. UI admin: tests de componente (lista, diálogo con motivo
  obligatorio).

## 12. Plan de smoke (staging)

1. Superadmin vinculado al número A. Desde otra cuenta, mandar un código desde
   el número A: sale el texto de conflicto de número con botón.
2. Tocar «Pedir revisión» dos veces: una sola fila `PENDING`, misma respuesta.
3. En el admin, abrir el pedido, ver la cuenta vieja, revocar con motivo. En la
   base: vínculo con `revoked_by`, `revoked_reason`, `revoked_kind = 'ADMIN'`.
4. En WhatsApp (dentro de las 24 h): llega el aviso. Mandar un código nuevo: se
   vincula.
5. Repetir con **Rechazar**: el aviso no explica el motivo; el pedido siguiente
   antes de 7 días no crea fila.
6. Conflicto de cuenta: texto de cuenta, sin botón.
7. Verificar que ninguna respuesta del bot contiene datos de la cuenta vieja.

## 13. Notas de implementación

- Fase 1: migración, modelo (`revokeById`, `link_review`), schemas Zod, tests de
  DB.
- Fase 2: servicio `link-review.ts`, textos, puerto de vinculación (conflicto
  distinto, botón, rama del toque).
- Fase 3: rutas admin, permiso, auditoría.
- Fase 4: pantalla de admin; aviso al pedido (y a la cuenta vieja, según D-2).
- Fase 5 (sólo si D-1 incluye panel): ruta protegida y sección web.
- El PR que complete esta spec lleva `Closes HOS-2939` en el body; los
  intermedios, ninguna palabra mágica.
- Es un cambio de WhatsApp con un canal externo: el smoke de staging es el gate
  (`status-needs-smoke-staging`).

## 14. Decisiones

### 14.1 Decisiones tomadas (owner, 2026-12-09, también en un comentario de HOS-2939)

- **D-1 → 1.** Sólo desde el bot (botón). Sin ruta ni sección en el panel. (El owner
  eligió primero la 2 y la revirtió a la 1 al ver el costo en D-2: un número tipeado no
  está probado.)
- **D-2 → 1.** Mail informativo a la cuenta vieja después de revocar, sin datos de
  quién pidió. Sin estado intermedio ni plazo de objeción.
- **D-3 → 1.** Unicidad + tope + enfriamiento (§6.5): un pedido abierto por número, 3
  cada 30 días, 7 días tras un rechazo, revalidación del conflicto en el servidor,
  respuesta única.
- **D-4 → 1.** Permiso nuevo `whatsapp.linkReview.manage`, asignado inicialmente sólo a
  SUPER_ADMIN.
- **D-5 → 1 + 3.** Aviso por WhatsApp si la ventana de 24 h está abierta; si no, queda
  pendiente y se entrega una vez con el siguiente mensaje de ese número
  (`requester_notified_at`). **Además**, si el pedido tiene `requester_user_id` (D-6),
  se manda un mail a esa cuenta al resolver (aprobado o rechazado). El mail no
  reemplaza al aviso por WhatsApp: los dos corren. La pantalla del admin muestra si el
  aviso por WhatsApp sigue pendiente.
- **D-6 → 1.** Se guarda `requester_user_id` leyendo el código sin consumirlo
  (`WhatsappLinkCodeModel.findPendingByHash`, sólo lectura). Si el código ya venció,
  queda nulo y no hay mail; sólo el aviso por WhatsApp.

### 14.2 Decisiones pendientes del owner

Ninguna. Las opciones originales se conservan abajo como registro.

### D-1. Desde dónde se pide la revisión

El pedido necesita un número **verificado**. Sólo el bot lo tiene: Meta prueba
que el mensaje sale de ese número. Un formulario en el panel recibiría un número
**tipeado**, sin prueba.

1. **Sólo desde el bot (botón).**
   - Hace: el botón de 6.2 es el único camino.
   - Pros: el número es verificable; sin superficie nueva en la web; sin oráculo
     por el panel; menos código.
   - Contras: quien no tiene WhatsApp a mano en ese momento no puede pedir.
   - Impacto: nada en `apps/web`; ruta protegida no existe.
2. **Desde el bot y desde el panel.**
   - Hace: además, un botón en el panel «Pedir revisión del número…».
   - Pros: más cómodo.
   - Contras: el número tipeado no está probado; cualquiera podría pedir la
     revisión de un número ajeno y la ruta tiene que contestar igual en todos
     los casos (anti-oráculo). Más superficie y más tests.
   - Impacto: ruta protegida, sección web, schemas, tests.
3. **Sólo el panel.** Descartada: sin prueba del número y contradice el pedido de
   resolver «desde el bot».

**Recomendada: 1.** El pedido se hace con un toque y desde el número que se
quiere liberar. Si hay demanda, el panel entra después con un diseño que no
acepte un número tipeado (por ejemplo, un pedido atado al código de vínculo).

### D-2. Avisar al dueño actual del número

El aviso por WhatsApp **no** sirve: ese número lo tiene en la mano quien pidió.
Sólo queda el mail de la cuenta vieja o el panel.

1. **Mail informativo después de revocar.**
   - Hace: «Se desvinculó tu WhatsApp del asistente por una revisión del equipo.
     Si no lo reconocés, contactanos». Sin dar datos de quién pidió.
   - Pros: informa sin frenar; deja rastro para el dueño; reutiliza el sistema de
     notificaciones.
   - Contras: no le da chance de oponerse antes.
   - Impacto: un tipo nuevo de notificación y su plantilla.
2. **Mail con objeción antes de revocar** (por ejemplo, 48 h).
   - Pros: el dueño viejo puede decir «ese número es mío».
   - Contras: el trámite pasa de minutos a días; hace falta un estado
     intermedio, un cron y reglas de «objeción»; más superficie para abuso.
   - Impacto: nuevo estado `AWAITING_OWNER`, cron, copy, tests.
3. **No avisar.**
   - Pros: nada que construir.
   - Contras: el dueño viejo pierde el asistente sin saber por qué.

**Recomendada: 1.** El admin ya ve la cuenta vieja y decide con motivo; el
mail avisa a posteriori sin demorar. La opción 2 se reconsidera si aparece un
caso de revocación equivocada.

### D-3. Protección contra abuso

1. **Unicidad + tope + enfriamiento (6.5).**
   - Hace: un pedido abierto por número, 3 cada 30 días, 7 días tras un rechazo;
     revalidación del conflicto en el servidor; sin respuesta distinta.
   - Pros: acota la cola y el ruido con reglas simples y verificables; sin
     dependencia nueva.
   - Contras: constantes que quizá haya que afinar; una persona con 3 pedidos
     válidos se queda sin poder pedir 30 días.
   - Impacto: contar filas en la tabla; sin Redis nuevo.
2. **Sólo unicidad.** Más simple, pero un número puede reabrir pedidos sin fin
   después de cada rechazo.
3. **Agregar un tope global diario** de pedidos nuevos a todo el sistema.
   - Pros: corta una inundación desde muchos números.
   - Contras: un atacante podría agotar el cupo y bloquear a los legítimos.
   - Impacto: un contador Redis más.

**Recomendada: 1.** Los números son escasos para un atacante (cada uno
necesita una línea de WhatsApp y un intento de código real), y la opción 3
introduce un vector de bloqueo.

### D-4. Permiso del admin

`AI_SETTINGS_MANAGE` (que usa `cost-report`) es sólo SUPER_ADMIN y habla de
credenciales de IA.

1. **Permiso nuevo `whatsapp.linkReview.manage`.**
   - Pros: separa «ver costos de IA» de «revocar un vínculo»; se puede dar a
     soporte sin dar el resto; el nombre dice lo que hace.
   - Contras: una migración de datos de roles (carril `role_permission`) y un
     valor nuevo de enum, que rompe los guards congelados del conteo de
     permisos.
   - Impacto: `PermissionEnum`, asignación inicial (SUPER_ADMIN, y ADMIN si el
     owner lo quiere), tests de conteo.
2. **Reutilizar `AI_SETTINGS_MANAGE`.**
   - Pros: cero cambios de permisos; consistente con `cost-report`.
   - Contras: sólo SUPER_ADMIN puede resolver; mezcla dominios.
   - Impacto: ninguno.

**Recomendada: 1**, con asignación inicial **sólo a SUPER_ADMIN** (idéntico
alcance hoy, sin mezclar dominios). Soporte se agrega después sin tocar código.

### D-5. Cómo se le avisa a quien pidió

La ventana de 24 h de WhatsApp (`outbound-sender.ts:41`) se cierra, y la capa
de salida no manda templates. Quien pidió desde el bot **no tiene cuenta
conocida** (D-6), así que tampoco hay mail seguro.

1. **Aviso por WhatsApp si está dentro de las 24 h; si no, queda pendiente y se
   entrega con el siguiente mensaje de la persona.**
   - Hace: el bot, al recibir cualquier mensaje de ese número, antes del aviso
     de «sin vincular», le dice «ya liberamos tu número, mandame un código
     nuevo» (una vez, `requester_notified_at`).
   - Pros: sin templates ni dependencias; funciona para cualquiera.
   - Contras: la persona no se entera hasta que escribe de nuevo.
   - Impacto: una lectura de «pedidos resueltos sin avisar» en el puerto de
     vinculación.
2. **Template de Meta aprobado.**
   - Pros: llega siempre.
   - Contras: hay que crear y aprobar el template, extender la capa de salida
     y puede costar por mensaje (categoría utility).
   - Impacto: capa de salida, copy de template, configuración en Meta.
3. **Mail al `requester_user_id` si se conoce (D-6), si no la opción 1.**

**Recomendada: 1**, con la nota de que el admin ve en la pantalla si
`requester_notified_at` está nulo. El template (2) queda para una spec aparte si
el volumen lo justifica.

### D-6. Quién es el que pidió

Al pedir, la persona mandó antes un código de vínculo de **su** cuenta, que no se
consumió. Se puede mirar sin consumirlo a qué usuario pertenece.

1. **Guardar `requester_user_id` leyendo el código sin consumirlo.**
   - Pros: el admin ve «esta cuenta quiere este número», que es la mejor señal
     para decidir; habilita avisar por mail (D-5.3).
   - Contras: un método nuevo de lectura sobre el código; si el código venció
     antes del toque, queda nulo.
   - Impacto: `WhatsappLinkCodeModel.findPendingByHash` (sólo lectura);
     lo guarda el servicio al responder el conflicto.
2. **No guardarlo.** El pedido es sólo del número. Pros: sin tocar el modelo de
   códigos. Contras: el admin decide sin saber para qué cuenta es.

**Recomendada: 1**, porque es el dato que más ayuda al admin a distinguir un
número reciclado real de un intento de tomar el número de otro. Lo que **no**
cambia: la persona nunca ve nada de la cuenta vieja.

## 15. Linear

Seguimiento canónico: HOS-2939. Relacionados: HOS-2921 (respuestas fijas y
freno de ritmo; toca el mismo puerto de vinculación), HOS-2930 (smoke donde
apareció), HOS-2185 (asistente de WhatsApp).
