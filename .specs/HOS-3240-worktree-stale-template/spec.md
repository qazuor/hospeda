---
title: Worktrees — un hospeda_template viejo no bloquea y la base clonada se pone al día sola
linear: HOS-3240
statusSource: linear
created: 2026-12-25
type: fix
areas:
  - devops
smokeGates:
  # El camino real (clonar un template viejo en el Postgres compartido y ponerlo
  # al día) sólo se ejerce en una máquina con Docker y worktrees reales.
  - status-needs-smoke-local
---

# Worktrees — un `hospeda_template` viejo no bloquea y la base clonada se pone al día sola

## 1. Summary

`wt-create.sh` deja de abortar cuando `hospeda_template` está viejo: avisa y sigue.
La base del worktree, que se clona después en `wt-db.sh ensure-ready`, se compara
con el código del checkout y recibe lo que le falta: migraciones, extras y
data-migrations de seed. Además, `template.sh build-candidate` se niega a construir
desde un checkout atrasado o sin compilar, y deja registrada la causa cuando falla.

Decisión del dueño (2026-12-25): opción 1 ("clonar y actualizar") más los dos
arreglos de `template.sh`. El mismo día sumó que `build-candidate` sólo acepte nombres
de candidato (6.5).

## 2. Problem

El template queda viejo cada vez que un merge a staging toca alguna de las rutas de
`database.templateFingerprintPaths` (`.qz/project.json`). Medido el 2026-12-25 sobre
los 21 días anteriores: **82 de 502 merges** lo invalidan, unos 4 por día. Con
sesiones en paralelo, reconstruirlo a mano no alcanza: los agentes se frenan o crean
el worktree a mano y sin base propia.

## 3. Goals

- G-1: un template viejo nunca impide crear un worktree.
- G-2: una base recién clonada termina con el esquema y las data-migrations del
  checkout, o el comando falla. Nunca queda vieja en silencio.
- G-3: `build-candidate` no puede producir un candidato que ya nace viejo.
- G-4: si un candidato falla, la causa se puede leer después.

## 4. Non-goals

- NG-1: reconstrucción o promoción automática del template (descartada: opción 2).
- NG-2: hook de aviso temprano (descartado: opción 3).
- NG-3: cambiar cómo se ponen al día las bases de worktrees que ya existían. Siguen
  con `do_schema_sync` (migraciones + extras), sin data-migrations.
- NG-4: las bases de integración `hospeda_it_*`, que tienen su propio mecanismo
  (HOS-2799 F5).

## 5. Current baseline

Verificado sobre `origin/staging` (`b0eaa2fe1b`).

- **El bloqueo está en el lugar equivocado.** `wt-create.sh` compara fingerprints y
  hace `exit 1`, pero no clona ninguna base. El clon ocurre en
  `wt-db.sh ensure-ready`, llamado por `wt-up.sh`.
- **Sacar el `exit 1` solo empeoraría las cosas.** Cuando `ensure-ready` crea la base,
  graba de inmediato el fingerprint del checkout en el estado (`CREATED=true` →
  `state_set_schema_fingerprint`). El chequeo siguiente la ve "current" y no la pone
  al día. Hoy eso es seguro sólo porque `wt-create.sh` ya abortó antes.
- **El comando que sugiere el error no sirve desde el clone principal.**
  `build-candidate` usa el checkout donde corre (`wt_root`). El clone principal está
  atrasado, así que el candidato nace con otro fingerprint y el bloqueo sigue.
- **Causa del fallo del 24/12.** `hospeda_template_candidate_20261224` se construyó
  desde el clone principal. Migraciones y extras pasaron; el seed cortó con
  `The requested module '@repo/verticals' does not provide an export named
  'resolveBusinessLinesChange'`: el `dist` del paquete no coincidía con el código. El
  segundo intento, en un worktree actualizado y compilado, salió bien. Instalar,
  compilar y construir llevó unos 2,5 minutos.
- **Orden en `wt-up.sh`.** La base se prepara (paso 3+4) antes de compilar los
  paquetes (paso 7). Las data-migrations de seed importan paquetes compilados.
- **La guía contradice al código.** `docs/guides/worktree-dev-environments.md` dice
  que `wt-create.sh` refresca el template solo y nunca bloquea; también dice que el
  auto-heal usa `db:push`, y usa `db:migrate`.

## 6. Proposed design

### 6.1 `wt-create.sh`: avisar y seguir

El chequeo se mantiene, pero su resultado es informativo. Si el template falta, no
tiene manifest o está viejo, imprime un `WARN` que dice que la base se pondrá al día
en `wt-up` y sigue. No sugiere reconstruir como paso obligatorio.

### 6.2 `wt-db.sh ensure-ready`: comparar el clon y ponerlo al día

Sólo cuando `ensure-ready` acaba de crear la base desde el template:

1. Leer el fingerprint del manifest que viajó dentro del clon
   (`hospeda_tooling.template_manifest`) y compararlo con
   `wt_template_fingerprint "$ROOT"`. Se lee del clon y no del template, que otra
   sesión pudo promover en el medio.
2. **Iguales:** camino rápido, como hoy.
3. **Distintos o sin manifest:** correr en orden `db:migrate`, `db:apply-extras` y
   `seed --data-migrate`, **sin** `--baseline-stamp`. El stamp marcaría como aplicadas
   migraciones cuyo contenido el template no tiene. Es el mismo orden y camino que
   usan staging y producción.
4. **Verificar**, no suponer (6.3).
5. Recién entonces grabar el fingerprint en el estado.

Si falla un paso de la puesta al día, se informa cuál y la base se construye desde cero
(6.3). Reintentar sobre el mismo clon podría fallar siempre: las migraciones de esquema
corren todas antes que las data-migrations, y una de éstas puede necesitar una columna
que ya se borró. Si la construcción desde cero también falla, no se graba el fingerprint
y el comando sale distinto de cero.

Una segunda corrida después de un fallo encuentra la base ya creada, con lo cual no
entraría en este camino. Por eso, apenas se crea la base, el estado guarda su nombre en
`dbHealPending`. Si la corrida siguiente lo encuentra, descarta esa base y empieza de
nuevo desde el template. Se guarda el nombre y no un booleano para que la marca nunca
habilite a borrar otra base.

Si el template no existe, la base se construye desde cero (6.3).

### 6.3 Verificación y divergencia

`drizzle-kit migrate` decide qué falta comparando timestamps, no nombres. Si el
template se construyó con migraciones que este checkout no tiene (un hotfix cortado
de `main`, una rama vieja), puede no aplicar nada y salir con éxito.

Después de migrar se compara el conjunto aplicado en `drizzle.__drizzle_migrations`
con `packages/db/src/migrations/meta/_journal.json` del checkout:

- **Falta alguna del checkout, o sobra alguna que el checkout no tiene:** la base no
  corresponde al código. Se borra ese clon recién creado y se construye desde cero
  con la cadena completa, avisando que tarda más.
- **Coinciden:** lista.

El borrado sólo puede alcanzar la base que esta misma corrida acaba de crear, o una
con `dbHealPending`. Nunca una base de trabajo preexistente.

La construcción desde cero usa la misma secuencia de seed que `template.sh`: sin
`--reset` y con las credenciales de Cloudinary vacías, para no tocar el servicio
externo. `do_full_provision` usa hoy `pnpm db:seed`, que incluye `--reset`; se
unifica en una función compartida.

### 6.4 `wt-up.sh`: compilar antes de preparar la base

La compilación de paquetes pasa a correr antes de `ensure-ready`. Es el mismo comando
con caché de turbo, sólo cambia el orden.

### 6.5 `template.sh build-candidate`: chequeos previos

Antes de borrar o crear ninguna base:

1. **Nombre.** `build-candidate` empieza con `dropdb --if-exists` sobre el nombre que
   recibe. Sólo se acepta `<template>_candidate_<sufijo>`, con `<template>` tomado de
   la configuración (hoy `hospeda_template`) y `<sufijo>` en `[a-z0-9_]+`. Cualquier
   otro nombre se rechaza, mostrando el formato esperado. Es una lista de lo permitido
   y no de lo prohibido, para cubrir también las bases de los worktrees y las que se
   agreguen después. Va primero porque no necesita red ni paquetes.
2. **Checkout atrasado.** `git fetch` de la rama base y comparación de
   `wt_template_fingerprint "$ROOT"` con `wt_template_fingerprint_ref origin/<base>`.
   Si difieren, se niega y explica cómo construir desde un worktree actualizado. Si
   el fetch falla, también se niega: sin red no se puede afirmar que está al día.
3. **Sin compilar.** Cargar el CLI de seed con `--help`, que importa todos sus módulos
   y sale antes de abrir la base. Si no carga, se niega, muestra el error original y
   el comando de build (`worktree.build` de `.qz/project.json`).

### 6.6 `template.sh`: registrar la causa del fallo

`build-candidate` guarda la salida completa en `.qz/wt-logs/template-<candidato>.log`
(ya ignorado por git) del clone principal, para que sobreviva al worktree. Si sale bien
lo borra, porque pesa unos 20 MB. Si falla,
imprime el paso, las últimas líneas y la ruta. Deja además un `COMMENT ON DATABASE`
en el candidato con el paso que falló y la ruta del log, así quien lo encuentre meses
después sabe qué es sin buscar en transcripciones.

## 7. Data model / contracts

- Sin cambios en el esquema de la aplicación, sin migraciones y sin env vars nuevas.
- `worktree-state.local.json`: nuevo campo opcional `dbHealPending: string | null`,
  el nombre de la base que quedó a medio preparar.
- Salida de `build-candidate`: `2` si se niega en los chequeos previos (no tocó
  ninguna base), `1` si falló construyendo.

## 8. UX / UI behavior

No aplica. Los mensajes de consola siguen el estilo de los scripts actuales.

## 9. Acceptance criteria

- AC-1: con el template viejo, sin manifest o inexistente, `wt-create.sh` crea el
  worktree, imprime el aviso y sale 0.
- AC-2: clonar un template viejo deja aplicadas todas las migraciones, extras y
  data-migrations del checkout.
- AC-3: clonar un template vigente no corre ninguna migración (camino rápido intacto).
- AC-4: si falla un paso de la puesta al día, la base se construye desde cero, con aviso.
  Si eso también falla, `ensure-ready` sale distinto de cero, no graba el fingerprint y
  la corrida siguiente reintenta. Una base a medio preparar nunca reemplaza al template
  (`refresh-template` se niega).
- AC-5: si el template tiene migraciones que el checkout no tiene, el clon se descarta
  y la base se construye desde cero, con aviso.
- AC-6: una base de worktree preexistente nunca se borra por este mecanismo.
- AC-7: ningún camino de estos scripts llama a Cloudinary.
- AC-8: `build-candidate` desde un checkout atrasado sale 2 sin crear ni borrar bases.
- AC-9: `build-candidate` con paquetes sin compilar sale 2 sin crear ni borrar bases y
  muestra el error original.
- AC-10: un candidato que falla deja log legible y comentario en la base.
- AC-11: `wt-up` en un worktree sin paquetes compilados compila antes de tocar la base.
- AC-12: la guía describe el comportamiento real, sin la mención a `db:push` ni al
  refresco automático.
- AC-13: `build-candidate` con un nombre fuera de `<template>_candidate_<sufijo>`
  (`hospeda_template`, `hospeda_dev`, la base de un worktree, un backup) sale 2 sin
  crear ni borrar bases.

## 10. Risks

- R-1: los datos demo sin data-migration (alojamientos, eventos, posts, reseñas:
  exentos de la regla de dual-write) no llegan al clon hasta la próxima
  reconstrucción. Se acepta; el aviso de `wt-create.sh` lo menciona.
- R-2: el primer `wt-up` tarda más cuanto más viejo es el template. Mitigación:
  reconstruirlo cada tanto sigue siendo posible y ahora es más confiable.
- R-3: una data-migration con un bug que sólo aparece sobre una base real cortaría el
  `wt-up` de todos. Es un fallo que hoy aparecería recién en staging.

- R-4: un backfill sin `meta.requiresColumns` cuya columna de origen se borró en una
  migración posterior no movería filas y quedaría registrado como aplicado. Es el mismo
  límite que tienen staging y producción al saltear versiones (HOS-433).

## 11. Open questions

Ninguna.

## 12. Implementation notes

- Tests en `scripts/__tests__/`, con el molde de `wt-remove.test.ts` (repo temporal y
  script real). `psql`, `createdb`, `dropdb`, `docker` y `pnpm` se reemplazan por
  ejecutables falsos en el `PATH` que registran las llamadas: los AC de "no crea ni
  borra" se prueban por ausencia en ese registro.
- Regresión primero: un test que reproduzca el clon viejo marcado como vigente.
- El smoke local cubre AC-2, AC-3 y AC-5 contra el Postgres real, con bases propias
  del smoke y sin tocar `hospeda_template`.
- Los scripts del skill `~/.claude/skills/worktree` delegan en los del repo; no se
  editan.

## 13. Linear

Canonical tracking:
HOS-3240
