# 07. Pruebas, fases y lanzamiento

## 1. Niveles

| Letra | Nivel | Dónde |
|---|---|---|
| U | Unitaria, función pura | `packages/*/test` |
| I | Integración con PostgreSQL | `packages/db/test/integration`, `packages/service-core/test`, `apps/api/test` |
| A | Ruta de la API: permiso, forma, error y proyección | `apps/api/test/routes` |
| W | Componente o página web y admin | `apps/web/test`, `apps/admin/test` |
| E | Punta a punta | `apps/e2e/tests` |
| S | Smoke a mano, además de la automática | Sección 6 |

Lo automatizable no queda solo en un smoke. Una prueba de integración que no corrió por falta de base **no** cuenta como verde: se mira la cantidad de casos ejecutados.

## 2. Mapa de criterios

| Historia | Criterios y niveles |
|---|---|
| US-1 | AC-1.1 (W E), AC-1.2 (W E), AC-1.3 (W E), AC-1.4 (W A), AC-1.5 (I A), AC-1.6 (I A W), AC-1.7 (I), AC-1.8 (I A), AC-1.9 (I A), AC-1.10 (A I), AC-1.11 (A), AC-1.12 (I), AC-1.13 (A I) |
| US-2 | AC-2.1 (I A E), AC-2.2 (I), AC-2.3 (A), AC-2.4 (I), AC-2.5 (U A), AC-2.6 (I), AC-2.7 (A), AC-2.8 (I), AC-2.9 (W), AC-2.10 (A), AC-2.11 (I W), AC-2.12 (A), AC-2.13 (A), AC-2.14 (I A) |
| US-3 | AC-3.1 (I W), AC-3.2 (A), AC-3.3 (I), AC-3.4 (I E), AC-3.5 (I), AC-3.6 (I A), AC-3.7 (A W), AC-3.8 (W E), AC-3.9 (I), AC-3.10 (W) |
| US-4 | AC-4.1 (A E), AC-4.2 (I), AC-4.3 (I W E), AC-4.4 (A W), AC-4.5 (I), AC-4.6 (I), AC-4.7 (I), AC-4.8 (I), AC-4.9 (I E), AC-4.10 (A), AC-4.11 (I A), AC-4.12 (I W), AC-4.13 (A) |
| US-5 | AC-5.1 (I E), AC-5.2 (I A W), AC-5.3 (I), AC-5.4 (I), AC-5.5 (I), AC-5.6 (A W E), AC-5.7 (A), AC-5.8 (I), AC-5.9 (I), AC-5.10 (I), AC-5.11 (I A) |
| US-6 | AC-6.1 (W E), AC-6.2 (U W), AC-6.3 (U W), AC-6.4 (U), AC-6.5 (I E), AC-6.6 (I W), AC-6.7 (U W), AC-6.8 (I), AC-6.9 (W A), AC-6.10 (U I), AC-6.11 (W), AC-6.12 (A), AC-6.13 (A E) |
| US-7 | AC-7.1 (I S), AC-7.2 (I), AC-7.3 (A W), AC-7.4 (I), AC-7.5 (A), AC-7.6 (I W), AC-7.7 (I S), AC-7.8 (I S), AC-7.9 (A), AC-7.10 (I), AC-7.11 (U I), AC-7.12 (A S), AC-7.13 (A), AC-7.14 (W), AC-7.15 (I), AC-7.16 (I), AC-7.17 (I) |
| US-8 | AC-8.1 (W E), AC-8.2 (I W), AC-8.3 (A I), AC-8.4 (A), AC-8.5 (W), AC-8.6 (W), AC-8.7 (W E), AC-8.8 (A S), AC-8.9 (E), AC-8.10 (W A), AC-8.11 (A S), AC-8.12 (U W), AC-8.13 (U W) |
| US-9 | AC-9.1 (U W), AC-9.2 (U E), AC-9.3 (U), AC-9.4 (U), AC-9.5 (U), AC-9.6 (U W), AC-9.7 (W), AC-9.8 (U W), AC-9.9 (U), AC-9.10 (U), AC-9.11 (W E), AC-9.12 (A W), AC-9.13 (W), AC-9.14 (W) |
| US-10 | AC-10.1 (W E), AC-10.2 (A W E), AC-10.3 (A), AC-10.4 (A), AC-10.5 (A), AC-10.6 (U A), AC-10.7 (I W), AC-10.8 (W) |
| US-11 | AC-11.1 (I), AC-11.2 (I), AC-11.3 (I), AC-11.4 (I), AC-11.5 (I A E), AC-11.6 (W E), AC-11.7 (I), AC-11.8 (I), AC-11.9 (I), AC-11.10 (I W), AC-11.11 (I), AC-11.12 (I W), AC-11.13 (I), AC-11.14 (I), AC-11.15 (I), AC-11.16 (I) |
| US-12 | AC-12.1 (U S), AC-12.2 (U S), AC-12.3 (U S), AC-12.4 (I), AC-12.5 (U), AC-12.6 (U), AC-12.7 (A) |
| US-13 | AC-13.1 (W), AC-13.2 (I W), AC-13.3 (I), AC-13.4 (I), AC-13.5 (A), AC-13.6 (I), AC-13.7 (U I), AC-13.8 (I) |
| US-14 | AC-14.1 (W E), AC-14.2 (U W), AC-14.3 (W), AC-14.4 (A I), AC-14.5 (I), AC-14.6 (A E), AC-14.7 (I W E), AC-14.8 (I W), AC-14.9 (I A W), AC-14.10 (I), AC-14.11 (I), AC-14.12 (U I W), AC-14.13 (I A W), AC-14.14 (I W), AC-14.15 (U I), AC-14.16 (U I), AC-14.17 (U I) |
| US-15 | AC-15.1 (I E), AC-15.2 (I), AC-15.3 (A W), AC-15.4 (I E), AC-15.5 (I E), AC-15.6 (I), AC-15.7 (A), AC-15.8 (A) |
| US-16 | AC-16.1 (W E), AC-16.2 (I), AC-16.3 (I E), AC-16.4 (I), AC-16.5 (I), AC-16.6 (I E), AC-16.7 (I), AC-16.8 (I), AC-16.9 (A), AC-16.10 (I), AC-16.11 (I), AC-16.12 (I), AC-16.13 (I), AC-16.14 (I), AC-16.15 (I), AC-16.16 (I), AC-16.17 (I) |
| US-17 | AC-17.1 (A W E), AC-17.2 (I W), AC-17.3 (I), AC-17.4 (A W) |
| US-18 | AC-18.1 (I W), AC-18.2 (A), AC-18.3 (I A), AC-18.4 (I A), AC-18.5 (I E S), AC-18.6 (I E S), AC-18.7 (I S), AC-18.8 (I), AC-18.9 (I), AC-18.10 (I), AC-18.11 (I), AC-18.12 (A), AC-18.13 (I W), AC-18.14 (I), AC-18.15 (I), AC-18.16 (I A W), AC-18.17 (I W), AC-18.18 (I A), AC-18.19 (I), AC-18.20 (I), AC-18.21 (I) |
| US-19 | AC-19.1 (A W), AC-19.2 (A I), AC-19.3 (A), AC-19.4 (A W), AC-19.5 (I A), AC-19.6 (W) |
| US-20 | AC-20.1 (A I), AC-20.2 (A), AC-20.3 (U A S), AC-20.4 (U A), AC-20.5 (A), AC-20.6 (U), AC-20.7 (A), AC-20.8 (A) |
| US-21 | AC-21.1 (I), AC-21.2 (I), AC-21.3 (U W), AC-21.4 (I) |
| US-22 | AC-22.1 (A W), AC-22.2 (A E), AC-22.3 (I), AC-22.4 (I), AC-22.5 (I), AC-22.6 (E S), AC-22.7 (E S), AC-22.8 (U), AC-22.9 (I), AC-22.10 (I) |

## 3. Pruebas que no pueden faltar

| Prueba | Qué error atrapa |
|---|---|
| Sincronizar B no toca A, con mutación del filtro por unidad en el borrado | Perder reservas de otra unidad |
| Dos publicaciones simultáneas con un solo lugar, con conexiones reales | Pasar el tope |
| Búsqueda: grupo barato chico más grupo caro grande | Sumar lugares de un grupo que no cumple |
| Búsqueda contra `combineUnitGroups` con casos al azar, de 1 a 100 personas | Un resultado que al abrirlo no tiene opciones, o al revés |
| Búsqueda: noches repartidas entre dos unidades | Ofrecer una estadía que obliga a mudarse |
| Resultados de fichas comunes antes y después, con la base de ejemplo | Regresión |
| 81 direcciones de cambio contra el catálogo real | Un nivel que se separó del resto |
| `hotel-premium` tiene todos los permisos; prueba de ficha común sin cambios con nueve planes | Cambiar la prueba de todos |
| Recálculo dos veces seguidas | Unidades que van y vienen |
| `combineUnitGroups` contra fuerza bruta | Una combinación más barata que no se muestra |
| Todas las tablas ligadas a la ficha figuran en la conversión y en la purga | Una tabla olvidada |
| Conversión con un error inyectado en cada paso | Estado a medias |
| Unión donde cada ficha tiene su portada | Chocar con la portada única o con sus CHECK |
| Sumar una ficha a un complejo de 6 unidades con 6 calendarios, comparando sus filas antes y después | Una unidad inventada o calendarios mezclados |
| Purga de una ficha común y de una múltiple, con la base real | Una tabla mal registrada que corta todas las purgas |
| Desconectar, borrar, purgar y reintentar con dos cuentas de Google, y con dos conexiones de una cuenta | Revocar la cuenta equivocada y perder la otra credencial |
| Una reseña pendiente después de aceptar una conversión, con el servicio de reseñas y el trigger de `updated_at` reales | Pedir de nuevo el OK sin motivo |
| Una reserva nueva entre el aviso y la confirmación de borrar | Borrar fechas que el dueño no vio |
| Código anterior contra la base expandida: `ON CONFLICT` de ocupación, calendario, exportación y resúmenes | Romper durante el despliegue |
| Respuesta pública contra una lista cerrada de campos | Filtrar nombres internos |

**Guards nuevos**, encadenados en `check:guards` y en uno de los dos jobs de CI:

1. Toda lectura de `accommodation_media` declara de quién son las fotos.
2. `accommodation_unit.status` se escribe solo en la publicación de unidades.
3. Los derivados de una ficha múltiple se escriben solo en `recomputeUnitDerivedFields`.

**Datos de ejemplo**: un complejo de 12 cabañas en 3 grupos, un hotel de 20 habitaciones y un hostel con dormis y privadas, con usuarios de prueba propios. Son datos de ejemplo y no van a producción.

## 4. Fases

Cada fase se integra en `epic/HOS-55-complejos-hoteles`. Una sola hoja con migración a la vez. Antes de cada hoja con migración o de admin se trae `staging` a la rama de la épica.

| Fase | Entrega | Depende de |
|---|---|---|
| F0 | Comprobaciones a mano: exportaciones reales de Airbnb y Booking, G18 con planes nuevos | |
| F1 | `plan.family`, claves del catálogo y filas de la prueba. Temprano y sola, por HOS-3258 | F0 |
| F2 | Esquema de unidades, índices nuevos, triggers, purga, modelos | F0 |
| F3 | Servicios y rutas de grupos, unidades, fotos, áreas, categoría y derivados. Función apagada | F2 |
| F4 | Publicación, recálculo, reconciliador | F1, F3 |
| F5 | Ocupación y calendarios por unidad, crons | F2 |
| F6 | Búsqueda, listados y combinaciones | F3 |
| F7 | Web del dueño: alta, unidades, áreas, publicar | F3, F4 |
| F8 | Calendario del dueño y conexiones | F5 |
| F9 | Ficha pública, consulta, tarjetas y filtro | F3, F6 |
| F10 | Planes ocultos, elección, bajada con elección, página de precios, admin de planes | F1, F4 |
| F11 | Chat, estadísticas, alertas, comparador | F5, F6, F9 |
| F12 | MCP, WhatsApp, importación, comprobación de la app móvil | F3 |
| F13 | Admin y conversión | F4, F5, F6 |
| F14 | Ayuda, traducciones, e2e completo, revisión de la rama entera | todas |

F1 y F2 pueden avanzar en paralelo salvo la integración de sus migraciones. F5, F6 y F7 van en paralelo. No todas las hojas necesitan leer todo: cada una cita su documento y sus criterios.

La ayuda suma artículos para cargar unidades, calendario por unidad, elegir plan y áreas comunes, y corrige crear, publicar y fotos.

## 5. Lanzamiento

Nada llega a `staging` hasta que F14 esté cerrada. Después, en staging y en producción por separado:

| Paso | Acción | Cómo se comprueba | Si falla |
|---|---|---|---|
| 1 | Desplegar la Release 1: migraciones, extras y datos, con la función apagada | Fichas comunes, calendario y publicación sin cambios (AC-22.1, AC-22.3) | Volver a la versión anterior: los índices viejos siguen |
| 2 | Desplegar la Release 2: se borran los cuatro índices viejos | Los calendarios sincronizan | Todavía no hay filas con unidad: se pueden recrear |
| 3 | Encender la función solo para las cuentas de prueba, con `forceOnUserIds` | Smokes de la sección 6 | Apagarla |
| 4 | Publicar los seis planes a la venta y con precio, `hotel-premium` primero | Página de precios, prueba de ficha común con los mismos valores | Publicar versiones no vendibles |
| 5 | Encender la función para todos | Un alta de cada categoría | Apagarla |
| 6 | Empezar las conversiones, de a una | Vista previa y URLs | Cancelar antes de aplicar |

La función es una fila de `feature_flags` con clave `accommodation-families`. Decide **crear o convertir**. No oculta lo que ya existe: si se apaga después del paso 5, las fichas múltiples publicadas siguen visibles, editables y cobrando. El reconciliador, la sincronización y la búsqueda nunca la consultan.

Desde que existe la primera fila con unidad no se vuelve a una versión anterior a la Release 1: se corrige hacia adelante.

Cada redeploy y la promoción a `main` necesitan el OK del dueño. La promoción lleva la decisión de novedades de cada PR y la revisión de los videos afectados.

## 6. Smokes

HOS-55 lleva `status-needs-smoke-staging` y `status-needs-smoke-prod`: toca cobros y calendarios reales.

| # | Staging | AC |
|---|---|---|
| S-1 | Alta de complejo, carga de 6 iguales y 2 distintas, publicación e inicio de la prueba | US-1, US-2, US-4, US-15 |
| S-2 | Calendario real de Airbnb y de Google en dos unidades, ida y vuelta, y desconectar una | US-7 |
| S-3 | Contratar Complejo Básico en el entorno de prueba de Mercado Pago con más unidades que el tope | AC-15.5 |
| S-4 | Baja con elección; y Común Pro a Complejo Básico, del mismo ciclo: checkout, días a favor, fecha del primer cobro y cancelación de la autorización anterior, sin doble cobro. Después, un segundo cambio antes del primer cobro: conserva el saldo | AC-16.1, AC-14.7, AC-14.9, AC-14.16 |
| S-11 | **Mercado Pago real, sin medir**: Común Premium **anual** a Complejo Básico **mensual**. El primer cobro queda a muchos meses. Leer la autorización: que la acepte, que respete la fecha exacta, que no cobre al autorizar, y qué le dice al cliente en el checkout y por email. Si no la respeta, no se lanza. En staging con el entorno de prueba; en producción, si el dueño lo aprueba | AC-14.12 |
| S-5 | Caché: cambiar un precio y verlo en ficha y listado | AC-8.11 |
| S-6 | Chat con fechas y con un grupo grande | US-12 |
| S-7 | Unir dos fichas, abrir las URLs viejas, revisar el enlace de exportación, y ensayar la vuelta atrás a mano | US-18 |
| S-8 | Teclado, lector de pantalla y celular de 360 px | AC-22.6, AC-22.7 |

| # | Producción | |
|---|---|---|
| S-9 | Página de precios, alta con una cuenta de prueba, y un cobro real si el dueño lo aprueba | |
| S-10 | Corrida del cron de calendarios con volumen real y duración | |

Se suman a `docs/billing/smoke-checklist.md` los pasos de cobro (S-3, S-4, S-9, S-11), en la hoja de planes.

## 7. Riesgos

| Riesgo | Impacto | Qué se hace |
|---|---|---|
| Un camino de calendario sin unidad | Reservas borradas o mezcladas | Trigger, parámetro obligatorio, mutación en la prueba |
| Fotos de unidades en la galería general | Portadas y tarjetas equivocadas | Guard 1 y AC-3.4 |
| Contar el tope fuera del lock | Más unidades que las pagadas | Conteo dentro del lock, reconciliador |
| Conflicto con HOS-3258 | Migraciones e instantáneas cruzadas | F1 temprano, regenerar siempre |
| HOS-3606 cambia menú, URLs e idiomas del panel mientras se construye | Enlaces rotos y textos de más | Traer `staging` antes de cada hoja de admin, helpers de rutas (`docs/04`, sección 9) |
| Rama larga contra `staging` | Integración pesada | Traer `staging` seguido, revisión final de la rama entera |
| Cron de calendarios con más conexiones | No termina | Concurrencia acotada, presupuesto, las más atrasadas primero, S-10 |
| La prueba de las fichas comunes cambia al sumar planes | Afecta a todos los clientes | Filas de prueba antes de vender, AC-15.6 |
| Mercado Pago no respeta un primer cobro a muchos meses | Cobro adelantado o autorización caída | S-11 antes de lanzar |
| Otro cambio de plan mientras corren los días a favor | Pierde el saldo pagado | El saldo se traslada siempre (AC-14.16), S-4 |
| El dueño pasa de común a complejo y no entiende el cobro | Reclamos | Días a favor y fecha antes de pagar, S-4 |
| Conversión mal preparada | Datos de un cliente mezclados | Vista previa, OK del dueño, copia, una por una |

El único punto sin salida simple es una conversión aplicada. Todo lo demás se apaga o se corrige hacia adelante.
