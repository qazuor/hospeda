# F7b. Páginas nuevas que no son de plata

Fase F7 de HOS-3606, segunda mitad. La otra mitad (suscriptores, cobros, pruebas, resumen del negocio) está en `F7a.md`. Código leído en staging `f5a7901d57`. Auditoría de origen: `hospeda-admin-audit-2026-12-25`.

## 1. Objetivo y criterio de salida

Que quien opera Hospeda pueda contestar desde el panel, sin base de datos ni consola, seis preguntas: si a una persona le llegó un mail, quién cambió algo, qué está roto, qué calendarios dejaron de sincronizar, desde cuándo falla una tarea y cómo recuperar algo borrado. Y que pueda escribirle a un grupo definido de personas sin copiar direcciones.

**Se termina cuando:**

1. Un mail de prueba de cada camino que manda por la app (cola, notificación, verificación de cuenta) aparece en Correo saliente con su estado de entrega en staging.
2. El control de CI de auditoría corre con la lista de rutas sin registro vacía, y ningún cambio sale si no se puede guardar su intención (F7.56b).
3. Errores muestra los problemas reales de las tres aplicaciones en staging y en producción, y con el token quitado dice "sin datos".
4. Las 13 listas con filtro de borrados tienen Restaurar.
5. Un envío a un grupo en staging, cortado a la mitad con un redeploy, termina sin repetir a nadie.

Cada punto lo prueba el smoke de su hoja; no hace falta una hoja de cierre.

## 2. Alcance y fuera de alcance

**MVP:** correo saliente con entrega y reenvío, estado básico de Brevo, correo directo a un grupo (HOS-970, decisión del dueño), errores de Sentry, auditoría de todo cambio del panel, calendarios con error, ocultar reputación externa, historial de corridas, restaurar borrados.

**V2, planificado con hojas:** línea de tiempo por persona, interruptor de WhatsApp, correos automáticos por condición, salud de integraciones, resumen semanal, Sentry y Brevo completos, y el catálogo de tableros y vistas de detalle de la sección 6.9.

**Fuera:**

- Todo lo de plata (F7a), bloquear cuentas y enlaces de la ficha (F2), bandeja y menú (F6), errores 500 que no llegan a Sentry (F0), errores visibles en pantalla (F1).
- Restaurar alojamientos, locales y experiencias: hoy no se borran, se purgan, y eso no tiene vuelta. Detalle en la sección 6.8.
- Editor visual de plantillas (HOS-15). Tablero de PostHog (HOS-46): PostHog ya no se usa, conviene cancelarlo.
- Consola SQL, redeploy, variables de entorno y copias de seguridad desde el panel: una sesión robada pasaría a ser control total.

## 3. Historias de usuario

### US-F7b-1 (MVP)

Como operador, quiero buscar a una persona por su correo y ver qué mails le mandamos y cómo terminó cada uno, para contestar "no me llegó el mail" sin pedirle a nadie que mire la base.

### US-F7b-2 (MVP)

Como operador, quiero volver a mandar un mail que falló y que quede registrado, para resolver el reclamo en el momento.

### US-F7b-3 (MVP)

Como operador, quiero ver de un vistazo si los mails están saliendo y llegando, para enterarme de un corte antes que los clientes.

### US-F7b-4 (MVP)

Como dueño, quiero que todo cambio hecho desde el panel deje registro de quién, sobre qué, qué acción y qué campos tocó, para poder reconstruir qué pasó.

### US-F7b-5 (MVP)

Como dueño, quiero filtrar ese registro por persona, por ficha y por acción, para encontrar un cambio en segundos.

### US-F7b-6 (MVP)

Como operador, quiero ver los problemas abiertos de la API, la web y el panel dentro del panel, para saber si algo está roto sin entrar a Sentry.

### US-F7b-7 (MVP)

Como operador, quiero ver qué calendarios de alojamientos dejaron de sincronizar y reintentar, para evitar una doble reserva.

### US-F7b-8 (MVP)

Como operador, quiero ver el historial de corridas de cada tarea programada con su error, para saber desde cuándo falla.

### US-F7b-9 (MVP)

Como operador, quiero restaurar algo borrado por error desde la misma lista, para no pedirlo por consola.

### US-F7b-10 (V2)

Como operador, quiero una línea de tiempo por persona con todo lo que hizo y le pasó, para atenderla con contexto.

### US-F7b-11 (V2)

Como dueño, quiero apagar y prender el asistente de WhatsApp desde el panel, para frenarlo sin un redeploy.

### US-F7b-12 (V2)

Como dueño, quiero tendencias y detalle de errores, mails, campañas e integraciones, para ver si mejoramos o empeoramos.

### US-F7b-13 (V2)

Como dueño, quiero un resumen periódico por mail y en el panel, para enterarme sin tener que entrar.

### US-F7b-14 (V2)

Como dueño, quiero un tablero resumen de cada parte de la plataforma, para entender el estado general.

### US-F7b-15 (V2)

Como operador, quiero entrar del resumen al detalle de cada cosa, para pasar del número al caso concreto.

### US-F7b-16 (MVP)

Como operador, quiero mandarle un mismo correo a un grupo definido de personas, por ejemplo los anfitriones que nunca publicaron, sabiendo antes a cuántas les llega, para no copiar direcciones a mano ni mandar de más.

### US-F7b-17 (V2)

Como dueño, quiero que algunos correos salgan solos cuando se da una condición, para no acordarme de mandarlos.

## 4. Criterios de aceptación

### US-F7b-1

- **AC-F7b-1.1** Given una persona con mails enviados por la cola y por envío directo de la app, When busco su dirección en Correo saliente, con mayúsculas o minúsculas, Then veo una fila por mail, ordenadas de la más nueva a la más vieja, con nombre legible de la plantilla, asunto si se guardó, origen, fecha y estado.
- **AC-F7b-1.2** Given un mail que todavía está en la cola o reintentando, When abro la lista, Then aparece como "En espera" o "Reintentando" con la cantidad de intentos, aunque no tenga fila en `notification_log`.
- **AC-F7b-1.3** Given un mail aceptado por Brevo, When Brevo avisa `delivered`, Then el mail pasa a "Entregado" con la hora del aviso.
- **AC-F7b-1.4** Given un mail aceptado por Brevo, When Brevo avisa `blocked`, `soft_bounce`, `hard_bounce`, `invalid_email`, `spam`, `deferred` o `error`, Then el mail muestra ese estado en español y, si Brevo mandó un motivo, una explicación nuestra, nunca el texto de Brevo.
- **AC-F7b-1.5** Given un aviso de Brevo repetido, o una base que no responde, When entra el webhook, Then el aviso repetido no crea otra fila, y la escritura fallida contesta 503 para que Brevo lo mande de nuevo.
- **AC-F7b-1.6** Given un mail de verificación, recuperación de clave, consulta o newsletter enviado con `sendAppEmail`, When Brevo lo acepta o lo rechaza, Then queda una fila en `notification_log` con plantilla, destinatario, resultado e id del proveedor, y ninguna columna contiene URL ni token.
- **AC-F7b-1.7** Given un mail de la lista, When abro su detalle, Then veo la secuencia creado, intentos, enviado, aviso de Brevo, y si falló el motivo traducido, nunca el contenido, un enlace del mail ni el texto crudo del proveedor.
- **AC-F7b-1.8** Given la lista de correo saliente, When carga, falla, queda vacía por filtros o no hay datos, Then cada caso se ve distinto, el vacío por filtros ofrece limpiarlos, y los filtros quedan en la URL.
- **AC-F7b-1.9** Given la ficha de una persona, When toco "Ver correos", Then se abre Correo saliente filtrado por su dirección.
- **AC-F7b-1.10** Given una dirección que rebotó hace más de 120 días, When corre la purga de `notification_log`, Then la fila `bounced` sigue y la dirección sigue suprimida; las demás filas vencidas se borran.
- **AC-F7b-1.11** Given avisos de entrega de más de 180 días, When corre su purga, Then se borran en lotes y `email_outbox` no pierde ninguna fila.

### US-F7b-2

- **AC-F7b-2.1** Given un mail de la cola en estado `failed`, When confirmo "Reenviar", Then se encola un mail nuevo con la misma plantilla y datos, y el original no cambia.
- **AC-F7b-2.2** Given un mail cuyo contenido no se guarda, por ejemplo un enlace de recuperación, When abro su detalle, Then no hay botón de reenvío y se explica qué tiene que hacer la persona; pedirlo por API contesta un error de negocio 4xx con código propio.
- **AC-F7b-2.3** Given una dirección que rebotó de forma definitiva o una cuenta borrada, When intento reenviar, Then la API contesta 409 con el motivo, el panel lo muestra y no se encola nada.
- **AC-F7b-2.4** Given un doble clic o un reintento de red, When llega dos veces el mismo `requestId`, Then se encola un solo mail y las dos respuestas nombran el mismo.
- **AC-F7b-2.5** Given un reenvío, When miro el mail nuevo y la auditoría, Then el nuevo enlaza al original y la auditoría dice quién lo reenvió.

### US-F7b-3

- **AC-F7b-3.1** Given mails de los últimos 7 días, When abro Correo saliente, Then veo enviados, entregados, rebotados, bloqueados y fallidos de 24 horas y 7 días, contados desde nuestra base.
- **AC-F7b-3.2** Given que nunca entró un aviso de Brevo, o que hay envíos en 24 horas y ningún aviso, When miro el estado de Brevo, Then dice "sin datos" o "no están llegando avisos", y nunca muestra 0 entregados como dato bueno.
- **AC-F7b-3.3** Given mails fallidos sin resolver, When abro Pendientes, Then hay una fila con cantidad, antigüedad del más viejo y enlace a la lista filtrada; si no se puede leer dice "sin datos".

### US-F7b-4

- **AC-F7b-4.1** Given un operador que cambia algo con una ruta admin de POST, PUT, PATCH o DELETE, When la ruta termina, Then hay una fila de auditoría con quién, entidad, id, acción, nombres de los campos enviados, resultado HTTP y fecha, sin excepciones.
- **AC-F7b-4.2** Given un cuerpo con email, clave o texto, When se registra el cambio, Then la fila contiene los nombres de los campos y ningún valor.
- **AC-F7b-4.3** Given un cambio rechazado por una regla de negocio o un error 500, When termina, Then también queda registrado, con su código de resultado.
- **AC-F7b-4.4** Given una ruta admin nueva que modifica datos y no pasa por el registro, When corre el CI, Then falla y nombra la ruta.
- **AC-F7b-4.5** Given un POST que sólo lee o previsualiza, When se declara exento, Then exige un motivo escrito y figura en la lista congelada; una exención sin registrar, o una vencida (su ruta ya no existe o ya no modifica), hacen fallar el control.
- **AC-F7b-4.6** Given las rutas admin que no usan la fábrica (conversaciones, IA y reinicio de métricas), When un operador las usa, Then también queda la fila de auditoría y la lista de excepciones de rutas sin registro está vacía.
- **AC-F7b-4.7** Given filas de cambios del panel de más de 12 meses, When corre la purga, Then se borran sólo las de ese tipo y las demás familias no se tocan.
- **AC-F7b-4.8** Given que la auditoría no se puede escribir, When el operador hace un cambio, Then el cambio no se hace y la API contesta 503; si lo que falla es sólo anotar el resultado, la respuesta no cambia, queda la intención como "Sin confirmar" y el fallo llega a Sentry sin valores.

### US-F7b-5

- **AC-F7b-5.1** Given el registro de cambios, When filtro por entidad, acción, id afectado o persona, Then veo sólo esas filas, y la combinación sobrevive a recargar porque está en la URL.
- **AC-F7b-5.2** Given una fila, When la miro, Then veo el nombre de quien lo hizo (o "cuenta borrada"), la acción en español, los campos y el resultado.
- **AC-F7b-5.3** Given la ficha de una persona, When abro sus permisos, Then veo el historial de roles otorgados y quitados con quién, cuándo y motivo.
- **AC-F7b-5.4** Given un ingreso al panel o a la web, o un cambio de clave con la sesión abierta, When queda en el registro de seguridad, Then dice por qué superficie fue y la IP sale de `getClientIp`, no de una cabecera falsificable.
- **AC-F7b-5.5** Given el código viejo que guardaba el cuerpo completo, When se retira, Then no queda ninguna función del repo que guarde un cuerpo de pedido en la auditoría.

### US-F7b-6

- **AC-F7b-6.1** Given problemas sin resolver en Sentry de api, web y admin, When abro Errores, Then veo cada uno con aplicación, título, cantidad, personas afectadas, última vez y enlace a Sentry, del más reciente al más viejo.
- **AC-F7b-6.2** Given el token de Sentry, When se inspecciona la respuesta de la API, el código del navegador y los logs, Then el token no aparece.
- **AC-F7b-6.3** Given que Sentry no responde, contesta 401 o 429, o la respuesta tiene otra forma, When abro Errores, Then la API contesta 200 con estado `unavailable` y motivo, y la pantalla dice "sin datos" y la hora del último dato bueno si lo hay.
- **AC-F7b-6.4** Given varias aperturas de la página en un minuto, When piden los datos, Then se llama a Sentry una sola vez por ventana de caché.
- **AC-F7b-6.5** Given problemas abiertos en producción, When abro Pendientes, Then hay una fila con cantidad y enlace a Errores; si Sentry no se pudo leer dice "sin datos".
- **AC-F7b-6.6** Given un entorno sin token configurado, When arranca la API y abro Errores, Then la API arranca igual y la pantalla dice "Sentry no está configurado en este entorno".

### US-F7b-7

- **AC-F7b-7.1** Given conexiones de calendario de varios alojamientos, When abro Calendarios, Then veo las que tienen error primero, con alojamiento, proveedor, última corrida y motivo.
- **AC-F7b-7.2** Given una conexión con tokens cifrados o dirección iCal, When la API la lista, Then la respuesta no incluye tokens, vectores, etiquetas ni la dirección iCal.
- **AC-F7b-7.3** Given una conexión con error, When toco "Reintentar", Then se sincroniza en el momento y la fila muestra el resultado nuevo.
- **AC-F7b-7.4** Given una conexión cuyo permiso fue revocado por el anfitrión, When reintento, Then el panel dice que el anfitrión tiene que reconectar y esa fila deja de ofrecer Reintentar mientras la pantalla sigue abierta.
- **AC-F7b-7.5** Given conexiones activas con error, When abro Pendientes, Then hay una fila con cantidad y enlace a la lista filtrada; si no se puede leer dice "sin datos".
- **AC-F7b-7.6** Given una ficha con reputación externa visible, When un operador confirma "Ocultar reputación externa", Then se ocultan enlace y reseñas externas, el panel dice cuántas y queda auditado.

### US-F7b-8

- **AC-F7b-8.1** Given una tarea programada, When abro su historial, Then veo sus corridas con estado, inicio, duración y procesados, filtrables por tarea, estado y fecha, con los filtros en la URL.
- **AC-F7b-8.2** Given una corrida que falló, When la abro, Then veo el mensaje de error y sus detalles.
- **AC-F7b-8.3** Given una corrida disparada a mano, When miro la auditoría, Then dice quién la disparó y qué tarea fue.

### US-F7b-9

- **AC-F7b-9.1** Given una lista con el filtro "incluir borrados", When hay filas borradas, Then se distinguen, ofrecen "Restaurar" a quien tiene el permiso y no ofrecen "Borrar".
- **AC-F7b-9.2** Given una fila borrada, When confirmo restaurar, Then vuelve a estar activa y la lista se actualiza sola.
- **AC-F7b-9.3** Given una fila borrada, When confirmo restaurar y la API contesta error, Then se ve el motivo y la fila sigue como borrada; si otro operador ya la había restaurado, la lista se actualiza y la muestra activa, sin error.
- **AC-F7b-9.4** Given lugares, organizadores, sponsors, posts, eventos, destinos, usuarios, amenidades, características, atracciones, puntos de interés, oficios y términos de moderación, When miro cada lista, Then todas tienen la acción de restaurar.

### US-F7b-10

- **AC-F7b-10.1** Given una persona con actividad, When abro su línea de tiempo, Then veo en orden pagos, mails, consultas, reseñas, cambios del panel e ingresos, filtrables por tipo.
- **AC-F7b-10.2** Given que una fuente falla, When cargo la línea de tiempo, Then se ve el resto y un aviso que nombra la fuente que falta.

### US-F7b-11

- **AC-F7b-11.1** Given el asistente prendido, When lo apago desde el panel, Then deja de responder en menos de un minuto sin redeploy, los mensajes entrantes se guardan y el cambio queda auditado.
- **AC-F7b-11.2** Given el asistente apagado por variable de entorno, When lo prendo desde el panel, Then sigue apagado y el panel explica que lo frena el entorno.

### US-F7b-12

- **AC-F7b-12.1** Given errores de los últimos 30 días, When abro el detalle de Errores, Then veo tendencia por aplicación y qué versión los introdujo.
- **AC-F7b-12.2** Given datos de Brevo, When abro su panel, Then veo tasas de entrega, rebote y queja, y campañas y contactos, con "sin datos" si Brevo no responde.
- **AC-F7b-12.3** Given las integraciones de la plataforma, When abro Salud, Then cada una muestra último éxito, último fallo y último aviso recibido.

### US-F7b-13

- **AC-F7b-13.1** Given el resumen periódico activo, When llega el día, Then se manda un mail con las cifras y sus comparaciones, y queda visible en el panel.
- **AC-F7b-13.2** Given que una fuente falla, When se arma el resumen, Then sale igual y esa parte dice "sin datos"; no muestra promedios sin su distribución diaria.

### US-F7b-14

- **AC-F7b-14.1** Given cualquier tablero resumen, When lo abro, Then cada cifra dice su período, su hora de cálculo y "sin datos" si no se pudo leer.
- **AC-F7b-14.2** Given una cifra de un tablero, When la toco, Then abre la lista que la explica, filtrada con el mismo período.
- **AC-F7b-14.3** Given un tema del catálogo de tableros, When abro su tablero, Then contesta con cifras la pregunta que ese tema tiene escrita.

### US-F7b-15

- **AC-F7b-15.1** Given una vista de detalle del catálogo, When la abro, Then es de sólo lectura salvo la acción que el catálogo nombra, está paginada en el servidor y no muestra secretos ni contenido privado de más.
- **AC-F7b-15.2** Given una acción de esas vistas, When la confirmo, Then pide confirmación y queda auditada.

### US-F7b-16

- **AC-F7b-16.1** Given el formulario de correo directo, When elijo "A un grupo", Then veo una lista fija de grupos con nombre y una frase que dice exactamente quién entra, sin poder escribir condiciones.
- **AC-F7b-16.2** Given un grupo elegido, When veo la previsión, Then dice a cuántas personas les llega, una muestra de hasta 10, y cuántas quedaron afuera por cada motivo: baja, rebote, cuenta borrada, bloqueada, interna, mail sin verificar, o ya recibió un correo de grupo en los últimos 7 días.
- **AC-F7b-16.3** Given la previsión, When confirmo, Then tengo que escribir la cantidad exacta de destinatarios; si cambió la cantidad o alguna de las personas desde que la vi, la API contesta 409, no se manda nada y veo la previsión nueva.
- **AC-F7b-16.4** Given un doble clic o un reintento con la misma clave, When llega de nuevo el envío, Then no se crea otro envío y se devuelve el que ya existe.
- **AC-F7b-16.5** Given un envío a un grupo en curso, When el proceso se corta, se redeploya o corren dos a la vez, Then sigue con los que faltan y a nadie le llega dos veces; el que quedó a mitad de camino se marca "Sin confirmar" y no se reintenta solo.
- **AC-F7b-16.6** Given los topes, When el grupo está vacío o pasa las 2000 personas, o ya hay otro envío a grupo en curso, Then la API lo rechaza con su motivo; y cuando acepta, salen como máximo 50 por minuto, también si alguien dispara la tarea a mano.
- **AC-F7b-16.7** Given una persona que se dio de baja de los correos directos, incluso después de confirmar, When le toca su turno, Then no se le manda y queda como "Dada de baja"; haberse dado de baja sólo del newsletter no la excluye.
- **AC-F7b-16.8** Given un envío a un grupo, When lo abro en el historial, Then veo el avance, los totales por resultado y la lista de personas con su resultado, paginada y filtrable.
- **AC-F7b-16.9** Given un envío en curso, When confirmo "Detener", Then no sale ninguno nuevo, el que ya estaba saliendo termina, los que faltaban quedan como "No se mandó" y no se puede reanudar.
- **AC-F7b-16.10** Given 10 intentos seguidos que Brevo rechazó o no contestó, When corre el envío, Then se detiene solo y el historial dice por qué; un límite de velocidad de Brevo no cuenta como rechazo y la persona vuelve a la espera.
- **AC-F7b-16.11** Given el envío a direcciones escritas a mano, de 1 a 20, When lo uso, Then funciona igual que hoy.
- **AC-F7b-16.12** Given un correo de grupo que Brevo aceptó, When Brevo avisa que se entregó, se abrió o rebotó, Then la persona pasa a "Entregado", "Abierto" o "Rebotó" en el historial, también si el aviso de entrega o rebote llegó antes de que guardáramos el envío.

### US-F7b-17

- **AC-F7b-17.1** Given una regla prendida, por ejemplo siete días sin publicar, When una persona la cumple, Then recibe el correo una sola vez por regla, respetando las mismas exclusiones y bajas que un envío a grupo.

## 5. Diseño funcional

Todas las pantallas usan los moldes de F5 y el mapa de F6. Las direcciones son las que reserva ese mapa y no hay redirecciones: cada hoja que toca una pantalla mudada usa la dirección final y espera a la hoja de F6 que la muda. Las hojas nombran también la entrada de menú. Todas las listas tienen cuatro estados distintos (cargando, con datos, vacía, error), filtros en la URL y la página anterior visible mientras llega la siguiente.

| Pantalla | Dirección propuesta | Permiso para ver | Acciones |
|---|---|---|---|
| Correo saliente | `/comunicacion/correo-saliente` | `DIRECT_EMAIL_VIEW` | Reenviar (`DIRECT_EMAIL_SEND`) |
| Correo directo a un grupo | dentro de `/comunicacion/correos` | `DIRECT_EMAIL_VIEW` | Enviar, detener (`DIRECT_EMAIL_SEND`) |
| Auditoría | la actual, que F6.10a muda a `/plataforma/auditoria` | `AUDIT_LOG_VIEW` | ninguna |
| Errores | `/plataforma/errores` | `SYSTEM_MAINTENANCE_MODE` | Abrir en Sentry |
| Calendarios | `/plataforma/calendarios` | `ACCOMMODATION_UPDATE_ANY` | Reintentar |
| Corridas | `/plataforma/corridas` | `SYSTEM_MAINTENANCE_MODE` | ninguna |

**Correo saliente.** Arriba, estado de Brevo y cifras de 24 horas y 7 días. Debajo, un buscador por dirección y filtros por plantilla, estado, origen y fechas. Fila: plantilla con nombre legible, destinatario, estado, fecha. Al tocarla se abre el detalle con la secuencia. Los estados son: En espera, Reintentando, Enviado, Entregado, Demorado, Rebotó, Bloqueado por el correo de destino, Falló, No se mandó.

**Correo directo a un grupo.** En el formulario de hoy, elegir entre "A direcciones que escribo" y "A un grupo". Con grupo: descripción, cantidad, muestra y excluidos por motivo. Confirmar pide escribir la cantidad. Después, el detalle muestra el avance, los totales y cada persona, con Detener.

**Auditoría.** Se lee como una frase: quién, qué hizo, sobre qué, qué campos, con qué resultado.

**Errores.** Tres contadores (API, web, panel) y la lista. Si Sentry no contesta: "Sin datos: Sentry no respondió. Último dato: 14:32".

**Calendarios.** Abre en "Con error". Si el anfitrión tiene que reconectar, lo dice y no ofrece reintentar.

**Corridas.** Se llega desde "Ver historial" en la tarjeta de cada tarea.

**Restaurar.** En cada lista, con "incluir borrados" activo, la fila borrada se ve apagada, con etiqueta y con Restaurar en lugar de Borrar.

**Qué significa "sin datos".** Que no se pudo leer. Nunca se reemplaza por cero, ni en una tarjeta, ni en Pendientes, ni en un tablero.

## 6. Diseño técnico

### 6.1 Correo saliente

**Un solo proveedor: Brevo.** "Resend" es un nombre viejo (`packages/notifications/src/transports/email/resend-transport.ts` tiene `BrevoEmailTransport`). Hay cinco caminos de envío:

| Camino | Dónde queda hoy | ¿Se puede reenviar? |
|---|---|---|
| Cola `email_outbox` | la fila, y una por intento en `notification_log` | Sí: guarda plantilla y datos |
| `NotificationService` (`notification.service.ts:95,312-360`) | `notification_log`, sin los datos del mail | No |
| `sendAppEmail` (`email-sender.ts:148`): verificación, clave, consultas, alta de newsletter | **en ningún lado** | No: enlaces de un solo uso |
| Correo directo | `direct_email_recipient`, con pantalla propia | No entra en esta lista |
| Newsletter | `newsletter_campaign_deliveries`, con pantalla propia | No entra en esta lista |

**Entrega.** El webhook (`apps/api/src/routes/webhooks/brevo.ts`) hoy guarda sólo el rebote definitivo de los mails comunes; descarta `delivered` y `soft_bounce`, y no acepta `blocked`, `deferred` ni `error` (`:131`). Se agrega `mail_delivery_event`, una fila por aviso, unida por el id de mensaje de Brevo y el destinatario. Se registra desde que se publica: los mails de verificación y clave anteriores no aparecen, y la pantalla lo dice.

**Estado que se muestra.** Una función pura, `resolveOutgoingMailStatus`: manda el último aviso por hora del hecho; sin avisos, el estado del envío.

**Endpoints**, bajo `/api/v1/admin/outgoing-mail`: `GET /` (lista), `GET /summary`, `GET /{id}`, `POST /{id}/resend`.

**Reenvío.** Encola una fila nueva, con `resent_from_id` apuntando a la original, que no cambia. Controles en este orden: 403, 400, 404, 422 `MAIL_NOT_RESENDABLE`, 409 `MAIL_ADDRESS_BOUNCED`, 409 `MAIL_ACCOUNT_CLOSED`, 409 `MAIL_STILL_QUEUED`.

**Bug encontrado.** `NotificationRetentionService` borra a los 120 días las filas `bounced`, que son las que impiden volver a escribirle a una dirección que rebota. Lo arregla F7.43.

**Datos personales.** Ni la API ni la pantalla muestran el contenido, los datos de la plantilla ni el texto de error del proveedor, que puede traer enlaces: sólo códigos propios. El motivo que manda Brevo se convierte en un código antes de guardarlo: el texto original no llega ni a la base ni al log.

### 6.2 Correo directo a un grupo

Extiende "Correos directos" (HOS-2685): hoy manda de 1 a 20 direcciones escritas a mano, dentro del mismo pedido (`apps/api/src/routes/direct-email/admin/messages.ts:145`, `DIRECT_EMAIL_MAX_RECIPIENTS`). Ese flujo no cambia.

**No es el newsletter.** Respeta la lista de bajas del correo directo (`direct_email_suppression`) y no mira la del newsletter. Se usa para avisos sobre la cuenta o la ficha. La pantalla lo dice.

**Grupos iniciales.** `now` es la hora del envío. "Vertical" es `accommodation`, `venue` o `experience`, sobre las tablas `accommodations`, `venues` y `experiences`.

| Clave | Nombre en pantalla | Quién entra, exactamente |
|---|---|---|
| `accommodation_never_published` | Anfitriones que cargaron un alojamiento y nunca publicaron | `owner_id` de fichas con `publication_status = 'DRAFT'`, `deleted_at IS NULL` y `created_at < now - 3 días`; sin otra ficha suya en esa tabla con estado distinto de `DRAFT`; ninguna de sus fichas de esa vertical tiene un `domain_event` `listing.status_changed` hacia `PUBLISHED`; se deja afuera a quien tenga fichas anteriores al primer evento de ese tipo |
| `venue_never_published` | Dueños de locales que nunca publicaron | lo mismo sobre `venues` |
| `experience_never_published` | Dueños de experiencias que nunca publicaron | lo mismo sobre `experiences` |
| `trial_ending_soon` | Pruebas que terminan en los próximos 7 días | `trial.user_id` con `status = 'TRIAL_ACTIVE'` y `ends_at` entre `now` y `now + 7 días` |
| `trial_expired_not_subscribed` | Terminaron la prueba y no se suscribieron | `trial.status = 'TRIAL_EXPIRED'`, `ends_at` en los últimos 60 días, sin `subscription` de la misma persona y vertical con `class = 'PRINCIPAL'` y estado `ACTIVE`, `GRACE_PERIOD`, `PAUSED` o `CANCEL_SCHEDULED` |
| `listing_down_by_billing` | Tienen una ficha bajada por falta de pago | `owner_id` de cualquier vertical con `publication_status = 'UNPUBLISHED_BY_BILLING'` y `deleted_at IS NULL` |
| `accommodation_published` | Anfitriones con un alojamiento publicado | `publication_status = 'PUBLISHED'` y `deleted_at IS NULL` en `accommodations` |
| `venue_published` | Dueños de locales publicados | lo mismo sobre `venues` |
| `experience_published` | Dueños de experiencias publicadas | lo mismo sobre `experiences` |
| `calendar_broken` | Anfitriones con un calendario que no sincroniza | `owner_id` de alojamientos publicados con `accommodation_calendar_sync.is_active` y `last_sync_status = 'ERROR'` |

**Quién queda siempre afuera**, en este orden: cuenta borrada, bloqueada, interna del equipo, mail sin verificar, baja del correo directo, dirección que rebotó, ya recibió un correo de grupo en los últimos 7 días, dirección repetida.

**Endpoints**, bajo `/api/v1/admin/direct-emails`: `GET /segments`, `GET /segments/{key}/audience`, `POST /group`, `GET /{id}/progress`, `GET /{id}/recipients`, `POST /{id}/stop`.

**Cómo se manda.** `POST /group` congela la lista en la base, una fila por persona, y contesta. Un cron por minuto manda. El tope de 50 por minuto se cuenta en la base, por intento y no por persona, así que vale también para una corrida manual y para quien se reintenta tras un límite de velocidad. Mandar, terminar y detener toman primero la fila del envío, para no pisarse (F7.90a).

**En qué orden se publica.** Primero la base y los lectores, después el motor, el avance y el botón de detener en el panel (F7.93b); la ruta que crea envíos (F7.89b) y el botón de enviar (F7.92) van al final. En ningún momento se puede mandar sin poder detener.

**Qué se confirma.** La cantidad y también la lista: la previsión trae un código que cambia si entra o sale una persona. Si cambió, el 409 trae la previsión nueva, sin la lista de personas.

**Cómo se une con la entrega.** Al guardar un envío aceptado se guarda el id de Brevo, que es con lo que el webhook encuentra a la persona. Si el aviso llega antes, lo recupera F7.90f.

**Cómo se evita mandar dos veces.** Cuatro barreras: clave de idempotencia única por envío, dirección única por envío, un solo envío a grupo activo a la vez, y la fila pasa a `sending` en la base **antes** de llamar a Brevo. Si el proceso se corta en ese punto, o Brevo no contesta, esa persona queda "Sin confirmar" y no se reintenta. Es una elección: antes que duplicar, que falte uno.

**Topes.** 2000 personas por envío, 50 por minuto, un correo de grupo por persona cada 7 días, y se detiene solo tras 10 intentos seguidos que Brevo rechazó o no contestó. El freno se decide en la base, en el mismo paso que guarda el resultado (F7.90e).

**Estados del envío.** `queued`, `sending`, `done`, `stopped`. De `stopped` no se vuelve.

### 6.3 Auditoría

**Dónde se engancha.** En `createAdminRoute` (`apps/api/src/utils/route-factory-tiered.ts:360`), como un middleware más después del control de permisos, sólo si el método modifica. Hay 370 archivos con rutas admin que modifican y 45 llaman hoy a `auditLog(`: con esto quedan todas.

**Qué guarda.** En `audit_log_entries`, con tipo nuevo `admin.mutation`: quién, entidad, id, acción, nombres de los campos de primer nivel que se mandaron y que la ruta declara en su esquema, código de resultado, ruta y fecha. Nunca valores. Lo pone F7.56, y con eso quedan cubiertas también las rutas de plata de F7a. Entidad y acción salen de la ruta; la ruta puede declararlas.

**Exenciones.** Algunos POST son lecturas. Van en una sola lista con su motivo (F7.59), que el control de CI compara con las rutas montadas.

**Rutas fuera de la fábrica.** Conversaciones (`routes/conversations/admin`), IA (`routes/ai/admin/translate.ts`, `post-generate.ts`) y `POST /admin/metrics/reset` (`routes/metrics/index.ts`).

**Control de CI.** Recorre la aplicación montada, como `route-own-gate-declaration.guard.test.ts`. Falla si una ruta modifica sin registro. La lista de excepciones sólo puede achicarse.

**Si la auditoría falla.** La regla aprobada es que todo cambio del panel queda registrado, así que no hay excepción: se guarda una fila de intención antes del cambio y otra con el resultado después (F7.56b). Si la primera no se puede guardar, el cambio no se hace y la API contesta 503, igual que hoy cuando un operador actúa dentro de la cuenta de un cliente (`account-write-audit.ts`). Si sólo falla la segunda, queda la intención como "Sin confirmar". F7.56 sola es un paso intermedio: la fase no se da por terminada sin F7.56b, y el control de CI (F7.57) la espera.

**Retención.** 12 meses para `admin.mutation`. Las demás familias no se tocan.

### 6.4 Sentry

`GET /organizations/{org}/issues/` desde el servidor (el endpoint por proyecto está discontinuado), con un token de sólo lectura (`event:read`). Tres variables nuevas, opcionales: `HOSPEDA_SENTRY_API_TOKEN`, `HOSPEDA_SENTRY_ORG_SLUG`, `HOSPEDA_SENTRY_PROJECT_SLUGS`. La API contesta siempre 200 con `state: 'ok' | 'unavailable'`, guarda el resultado 60 segundos y conserva el último dato bueno.

### 6.5 Calendarios y reputación

`GET /api/v1/admin/accommodation-calendars` y `POST .../{accommodationId}/sync`. Columnas elegidas a mano: la tabla tiene tokens cifrados y la dirección iCal, que es secreta. El reintento usa los mismos servicios que el botón del anfitrión y contesta 200 aunque la sincronización falle, con el tipo de falla y sin el mensaje del proveedor. El tipo no se guarda: al recargar, una conexión que hay que reconectar vuelve a ofrecer Reintentar (HOS-2960).

La reputación externa ya tiene su endpoint de ocultar en las tres verticales (`disable-reputation.ts`); falta el botón.

### 6.6 Corridas de tareas

La API ya está completa (`apps/api/src/routes/cron-admin/runs.ts`). Falta la pantalla. Ojo: contesta `{items,total,page,pageSize}`, no el sobre estándar. Quién disparó una corrida manual sale de la auditoría.

### 6.7 Restaurar

Un `RestoreRowButton` hermano de `DeleteRowButton`, y tres cambios por entidad: hook, columna y `deletedAt` en el esquema de la fila, que hoy se descarta sin aviso. Si otro operador restauró antes, la API contesta 200 igual: la lista se vuelve a pedir y manda el servidor. Los endpoints ya existen para las 13 listas.

### 6.8 Por qué no se restauran alojamientos, locales ni experiencias

La auditoría decía que la API podía restaurarlos. No es así: no hay ruta que los borre de forma recuperable. El dueño y el panel usan la purga (`PB12`, `packages/verticals/src/publication/purge-listing.ts`), que deja la ficha en `PURGED`, borra su contenido y es definitiva. El filtro "incluir borrados" de esas listas no tiene de dónde traer filas nuevas; conviene que F5 lo saque.

### 6.9 Catálogo de tableros y vistas de detalle (V2)

El dueño pidió resúmenes y vistas detalladas de todo. Un tablero contesta una pregunta y cada cifra lleva a la lista que la explica. Todos usan la misma pieza (F7.97): período, comparación, hora de cálculo y "sin datos". Embudos, cohortes y mapas de calor siguen en Umami. Direcciones: los tableros en `/plataforma/tableros/<tema>` y los detalles en `/plataforma/detalle/<tema>`.

| Tipo | Vista | Pregunta que contesta | De dónde sale | Hoja |
|---|---|---|---|---|
| Tablero | Comunicaciones | ¿Cuánto comunicamos y cuánto llega? | `email_outbox`, `notification_log`, `mail_delivery_event`, `newsletter_campaign_deliveries`, `direct_email_recipient`, `whatsapp_outbound_message` | F7.97a |
| Tablero | Turistas | ¿Cuántas personas se registran, vuelven y qué usan? | `users`, `session`, `user_bookmarks`, `tourist_price_alerts`, `user_search_history` | F7.97b |
| Tablero | Huéspedes y consultas | ¿Cuántas consultas entran y cuántas quedan sin respuesta? | `conversations`, `messages` | F7.97c |
| Tablero | Anfitriones | ¿Qué anfitriones publican, responden y se están yendo? | `accommodations`, `venues`, `experiences`, `conversations`, `trial` | F7.97d |
| Tablero | Catálogo | ¿Qué fichas y destinos se miran y cuáles nadie ve? | `entity_views`, `entity_interactions` y sus resúmenes mensuales, `entity_favorite_activity` | F7.97e |
| Tablero | Contenido | ¿Qué posts y eventos rinden y qué quedó viejo? | `posts`, `events`, `entity_views`; `GET /posts/trend` ya existe sin pantalla | F7.97f |
| Tablero | Conversaciones | ¿Qué tan rápido se contesta y dónde se corta la charla? | `conversations`, `messages`, `conversation_notification_schedules` | F7.97g |
| Tablero | Reseñas | ¿Qué dicen de cada lugar y cuántas esperan moderación? | `accommodation_reviews`, `venue_reviews`, `experience_reviews`, `destination_reviews`, `host_trade_reviews` y respuestas; `GET /moderation/reviews/pending-count` | F7.97h |
| Tablero | Búsquedas | ¿Qué busca la gente y no encuentra? | `user_search_history` con `result_count` | F7.97i |
| Tablero | Uso y costo de IA | ¿Cuánto gastamos en IA, en qué y quién? | `ai_usage`, `ai_conversations`; `GET /ai/usage/monthly`, `GET /ai/usage/by-user`, `GET /whatsapp-assistant/cost-report` | F7.97j |
| Tablero | Proveedores y aliados | ¿Se usan los beneficios y qué obtiene cada aliado? | `host_trade_benefit_usages` (sólo `CONFIRMED`), `partner_logo_clicks` y su resumen mensual, `qr_code_scans` | F7.97k |
| Tablero | Reservas y salidas | ¿Cuántas reservas y lugares se mueven en locales y experiencias? | `venue_reservation`, `venue_guest_list_entry`, `experience_departures` | F7.97l |
| Tablero | Estado general de la plataforma | ¿Cómo está todo hoy, en una sola pantalla? | una cifra de cada tablero anterior, más Salud y Errores | F7.97m |
| Detalle | Reservas y listas de invitados de locales | ¿Qué pasó con la reserva de esta persona? | `venue_reservation`, `venue_reservation_member`, `venue_event_guest_list` | F7.98a |
| Detalle | Salidas y promociones de experiencias y locales | ¿Qué salidas y promociones tiene cargadas cada ficha? | `experience_departures`, promociones de local y de experiencia | F7.98b |
| Detalle | Redirecciones de direcciones viejas | ¿A dónde va esta dirección vieja y quién la creó? | `entity_slug_history` y `SlugRedirectService` | F7.98c |
| Detalle | Aplicaciones de IA conectadas a cuentas | ¿Qué aplicaciones externas entran a esta cuenta? | `oauth_consent`, `oauth_client`, `AiConnectionService` | F7.98d |
| Detalle | Quién entra a cada cuenta ajena | ¿Quién operó esta cuenta y qué cambió? | `account_access_grant`, `account_access_session`, y `audit_log_entries` por sesión (`listWritesByStay`, `auditLogEntry.model.ts:233`) | F7.98e |
| Detalle | Tráfico de una ficha, como lo ve su dueño | ¿Qué números ve este anfitrión o aliado? | `ListingTrafficStatsService`, `ListingEngagementService`, `PartnerStatsService` | F7.98f |
| Detalle | Búsquedas sin resultados | ¿Qué búsquedas fallan más y con qué filtros? | `user_search_history` donde `result_count = 0` | F7.98g |

### 6.10 Otras hojas V2

Línea de tiempo por persona (F7.94a a c), interruptor de WhatsApp (F7.95a y b), correos automáticos por condición (F7.93c), salud de integraciones (F7.96a), resumen semanal (F7.96b y c), Sentry completo (F7.96d) y Brevo completo (F7.96e).

### 6.11 Hojas

| Hoja | Versión | Complejidad | Título | Depende de |
|---|---|---|---|---|
| F7.40 | mvp | 2 | Guardar en la base los avisos de entrega de cada mail | - |
| F7.41 | mvp | 2 | Registrar si Brevo entregó, bloqueó o rebotó cada mail | F7.40 |
| F7.42 | mvp | 2 | Dejar registro de los mails de verificación, clave y consultas | - |
| F7.43 | mvp | 1 | No olvidar a los 120 días las direcciones que rebotan | - |
| F7.44 | mvp | 3 | Leer en una sola lista todos los mails enviados | F7.40 |
| F7.44b | mvp | 2 | Leer la historia completa de un mail | F7.44 |
| F7.45 | mvp | 2 | API para buscar mails enviados y ver el detalle de uno | F7.44b |
| F7.46 | mvp | 3 | Pantalla Correo saliente: qué le mandamos a cada persona | F7.41, F7.42, F7.45, F5.44, F5.64, F6.2d |
| F7.47 | mvp | 2 | Detalle de un mail: por dónde pasó y por qué falló | F7.46 |
| F7.48 | mvp | 3 | API para reenviar un mail que falló | F7.45, F7.56 |
| F7.49 | mvp | 1 | Botón para reenviar un mail desde el panel | F7.47, F7.48 |
| F7.50 | mvp | 2 | API con el estado básico de Brevo: cuántos mails salen y llegan | F7.45 |
| F7.51 | mvp | 1 | Tarjeta de estado de Brevo arriba de Correo saliente | F7.46, F7.50 |
| F7.52 | mvp | 1 | Purgar los avisos de entrega viejos | F7.40 |
| F7.53 | mvp | 1 | Ir de la ficha de una persona a sus correos | F7.46, F6.9a |
| F7.54 | mvp | 1 | Mails fallidos en la bandeja de Pendientes | F7.46, F7.48, F6.3b, F6.3g |
| F7.55 | mvp | 2 | Preparar la tabla de auditoría para saber qué se tocó | F7.40 |
| F7.56 | mvp | 3 | Registrar quién, qué y qué campos en todo cambio del panel | F7.55 |
| F7.56b | mvp | 3 | No hacer ningún cambio del panel que no se pueda registrar | F7.56 |
| F7.57 | mvp | 3 | Que el CI falle si una ruta admin cambia algo sin dejar registro | F7.56b |
| F7.58 | mvp | 2 | Registrar también los cambios en conversaciones, IA y métricas | F7.57 |
| F7.59 | mvp | 2 | Marcar las consultas que no son cambios y nombrar bien las raras | F7.57 |
| F7.60 | mvp | 1 | Borrar la auditoría del panel a los 12 meses | F7.56 |
| F7.61 | mvp | 2 | API de auditoría con filtros por afectado, entidad y persona | F7.55 |
| F7.62 | mvp | 3 | Pantalla de auditoría que se entiende y se filtra | F7.61, F5.44, F5.64, F6.2d, F6.10a |
| F7.63 | mvp | 1 | Sacar el código viejo que guardaba el cuerpo completo | F7.57 |
| F7.64 | mvp | 2 | API con el historial de roles de una persona | - |
| F7.65 | mvp | 1 | Mostrar el historial de roles en los permisos de una persona | F7.64, F6.9a |
| F7.66 | mvp | 1 | Saber si un ingreso fue al panel o a la web, con la IP real | - |
| F7.67 | mvp | 1 | Variables de entorno para leer Sentry desde la API | - |
| F7.68 | mvp | 2 | Leer de Sentry los problemas abiertos sin exponer el token | F7.67 |
| F7.69 | mvp | 2 | API de problemas abiertos con memoria de un minuto | F7.68 |
| F7.70 | mvp | 2 | Pantalla Errores: qué está roto en la API, la web y el panel | F7.69, F5.44, F6.2d |
| F7.71 | mvp | 2 | Errores abiertos en la bandeja de Pendientes | F7.70, F6.3b, F6.3g |
| F7.72 | mvp | 3 | API con el estado de todos los calendarios conectados | - |
| F7.73 | mvp | 2 | Reintentar desde el panel un calendario con error | F7.72 |
| F7.74 | mvp | 3 | Pantalla Calendarios: cuáles dejaron de sincronizar | F7.73, F5.44, F5.64, F6.2d |
| F7.75 | mvp | 1 | Calendarios con error en la bandeja de Pendientes | F7.74, F6.3b, F6.3g |
| F7.76 | mvp | 2 | Ocultar la reputación externa de una ficha desde el panel | F6.5a, F6.5b, F6.5f |
| F7.77 | mvp | 2 | Historial de corridas de cada tarea programada | F5.44, F5.64, F6.2d |
| F7.78 | mvp | 1 | Ver el error y los detalles de una corrida | F7.77 |
| F7.79 | mvp | 2 | Botón Restaurar en las listas, empezando por lugares de eventos | - |
| F7.80 | mvp | 2 | Restaurar organizadores y sponsors borrados | F7.79 |
| F7.81 | mvp | 2 | Restaurar posts y eventos borrados | F7.79 |
| F7.82 | mvp | 2 | Restaurar destinos y usuarios borrados | F7.79 |
| F7.83 | mvp | 2 | Restaurar amenidades y características borradas | F7.79 |
| F7.84 | mvp | 2 | Restaurar atracciones y puntos de interés borrados | F7.79 |
| F7.85 | mvp | 2 | Restaurar oficios y términos de moderación borrados | F7.79 |
| F7.86 | mvp | 3 | Catálogo fijo de grupos: quién entra en cada uno | - |
| F7.87 | mvp | 3 | Ver a cuántas personas llega un grupo antes de escribirles | F7.86, F7.88 |
| F7.88 | mvp | 2 | Preparar la base para envíos largos que se pueden cortar | F7.55, F6.7b |
| F7.88b | mvp | 2 | Que el correo de 1 a 20 siga igual cuando existan envíos a grupos | F7.88 |
| F7.89 | mvp | 3 | Congelar la lista de un envío a un grupo y dejarlo en cola | F7.87, F7.88b |
| F7.90a | mvp | 3 | Reglas en la base para tomar, terminar y detener un envío | F7.88b |
| F7.90e | mvp | 3 | Guardar cada resultado y frenar el envío en el mismo paso | F7.90a |
| F7.90c | mvp | 2 | Saber si Brevo rechazó un mail, pidió esperar o no contestó | - |
| F7.90d | mvp | 3 | Mandar el correo a un grupo de a tandas y frenar si Brevo falla | F7.89, F7.90e, F7.90c |
| F7.90f | mvp | 2 | No perder los avisos de Brevo que llegan antes de guardar el envío | F7.90d, F7.41 |
| F7.90b | mvp | 1 | Que el envío a un grupo avance solo, 50 correos por minuto | F7.90d |
| F7.89b | mvp | 2 | Abrir por API el envío a un grupo | F7.56, F7.90b, F7.93a, F7.93b, F7.90f |
| F7.91 | mvp | 3 | Elegir un grupo al escribir un correo directo | F7.87 |
| F7.92 | mvp | 2 | Confirmar el envío a un grupo escribiendo la cantidad | F7.89b, F7.91, F7.93b |
| F7.93a | mvp | 2 | API para seguir el avance de un envío a un grupo | F7.89 |
| F7.93d | mvp | 1 | API para detener un envío a un grupo | F7.56, F7.90a, F7.93a |
| F7.93b | mvp | 2 | Ver el avance y el resultado por persona de un envío a un grupo | F7.93a, F7.93d |
| F7.94a | v2 | 3 | API de la línea de tiempo de una persona | F7.44, F7.61 |
| F7.94b | v2 | 3 | Actividad de una persona, en una línea de tiempo | F7.94a, F6.9a |
| F7.94c | v2 | 2 | Sumar ingresos, reseñas y accesos a la línea de tiempo | F7.94b |
| F7.93c | v2 | 3 | Mandar correos directos solos cuando se da una condición | F7.92 |
| F7.95a | v2 | 3 | Freno del asistente de WhatsApp en la configuración | - |
| F7.95b | v2 | 1 | Interruptor de WhatsApp en el panel | F7.95a, F6.8 |
| F7.96a | v2 | 3 | Salud de las integraciones en una pantalla | F7.41, F6.2d |
| F7.96b | v2 | 3 | API del resumen periódico para el dueño | F7.69, F7.97 |
| F7.96c | v2 | 3 | Mandar el resumen semanal por mail | F7.96b |
| F7.96f | v2 | 1 | Ver el resumen semanal en el panel | F7.96b |
| F7.96d | v2 | 3 | Sentry completo: tendencia, versiones y detalle | F7.70 |
| F7.96e | v2 | 3 | Brevo completo: entregabilidad, campañas y contactos | F7.51 |
| F7.97 | v2 | 3 | Pieza común de los tableros: período, cifra y sin datos | F6.2d |
| F7.97a | v2 | 3 | Tablero: comunicaciones | F7.97, F7.50 |
| F7.97b | v2 | 3 | Tablero: turistas | F7.97 |
| F7.97c | v2 | 3 | Tablero: huéspedes y consultas | F7.97 |
| F7.97d | v2 | 3 | Tablero: anfitriones | F7.97 |
| F7.97e | v2 | 3 | Tablero: catálogo | F7.97 |
| F7.97f | v2 | 3 | Tablero: contenido | F7.97 |
| F7.97g | v2 | 3 | Tablero: conversaciones | F7.97 |
| F7.97h | v2 | 3 | Tablero: reseñas | F7.97 |
| F7.97i | v2 | 3 | Tablero: búsquedas | F7.97 |
| F7.97j | v2 | 3 | Tablero: uso y costo de IA | F7.97 |
| F7.97k | v2 | 3 | Tablero: proveedores y aliados | F7.97 |
| F7.97l | v2 | 3 | Tablero: reservas y salidas | F7.97, F7.98a |
| F7.97m | v2 | 3 | Tablero: estado general de la plataforma | F7.97a, F7.97b, F7.97c, F7.97d, F7.97e, F7.97f, F7.97g, F7.97h, F7.97i, F7.97j, F7.97k, F7.97l, F7.70, F7.96a |
| F7.98a | v2 | 3 | Detalle: reservas y listas de invitados de locales | F5.44, F5.64, F6.2d |
| F7.98b | v2 | 3 | Detalle: salidas y promociones de experiencias y locales | F5.44, F5.64, F6.2d |
| F7.98c | v2 | 3 | Detalle: redirecciones de direcciones viejas | F5.44, F5.64, F6.2d |
| F7.98d | v2 | 3 | Detalle: aplicaciones de IA conectadas a cuentas | F5.44, F5.64, F6.2d |
| F7.98e | v2 | 3 | Detalle: quién entra a cada cuenta ajena | F7.62 |
| F7.98f | v2 | 3 | Detalle: tráfico de una ficha, como lo ve su dueño | F5.44, F5.64, F6.2d |
| F7.98g | v2 | 3 | Detalle: búsquedas sin resultados | F5.44, F5.64, F6.2d |
| F7.99 | v2 | 2 | Guardar también las búsquedas de personas sin cuenta | - |

## 7. Datos y migraciones

Tres migraciones estructurales en el MVP, en serie. El número se asigna al lanzar cada una.

1. **F7.40**: tabla `mail_delivery_event`; `resent_from_id` en `email_outbox`; índices por dirección, por id de mensaje y por mail de la cola en `email_outbox` y `notification_log`.
2. **F7.55**: `entity`, `action`, `changed_fields`, `intent_id` y sus índices en `audit_log_entries`.
3. **F7.88**: columnas de grupo en `direct_email_message`, tabla `direct_email_group_attempt` (una fila por intento), `user_id`, `failure_kind` y único por dirección en `direct_email_recipient`, y tres valores de enum.

El orden entre ellas es sólo para que no choquen las migraciones: auditoría no depende de correo. Todas agregan; ninguna borra ni cambia datos. No hay datos semilla nuevos: los permisos que se usan ya los tienen los roles.

**Retención:** avisos de entrega 180 días, auditoría del panel 12 meses. `email_outbox` no se purga: su `dedup_key` es lo que impide repetir avisos.

**Variables de entorno:** las tres de Sentry. Las carga el dueño en Coolify, en staging y en producción.

## 8. Pruebas

- **Lógica pura:** estado de un mail, entidad y acción de una ruta, traducción de errores.
- **Base:** la unión de las dos fuentes de mail, cada grupo con quien entra y quien no, los índices únicos del envío a grupo.
- **API:** permisos, orden de errores y que las respuestas no lleven secretos.
- **Cortes:** el envío a grupo se prueba matando el proceso entre "marcar" y "mandar", con dos conexiones a la vez, dos tandas en el mismo minuto y Detener durante un intento.
- **Panel:** los cuatro estados de cada lista y los filtros en la URL.
- **Smoke en staging:** entrega y reenvío de mail (F7.41, F7.46, F7.48), auditoría (F7.56), Sentry (F7.70), reintento de calendario (F7.73) y envío a grupo completo, con Detener (F7.92). En staging sólo se manda a direcciones permitidas.

## 9. Riesgos

| Riesgo | Qué se hace |
|---|---|
| Brevo no tiene activados los avisos nuevos y todo queda en "Enviado" | F7.50 lo detecta y dice que no llegan avisos. El dueño los activa en cada entorno |
| Mandarle a un grupo dos veces, o a quien no correspondía | Cuatro barreras contra repetir, cantidad escrita a mano, 409 si la lista cambió, y Detener |
| Un correo a un grupo grande baja la reputación del dominio | Topes, exclusión de rebotes y mails sin verificar, y corte automático |
| Usar los grupos para promociones y saltear la baja del newsletter | Texto fijo en la pantalla; los grupos son por situación de la cuenta |
| La auditoría agrega dos escrituras a cada cambio | Son inserciones chicas. Si falla la intención, el cambio no se hace y la API contesta 503; si falla sólo el resultado, la respuesta no cambia |
| Ruido en la auditoría por POST de lectura | F7.59 los clasifica uno por uno |
| Un error de calendario trae la dirección iCal | F7.72 limpia las direcciones del mensaje |
| Choque con HOS-3311 y HOS-3319 (adjuntos y propuestas por mail) | Tocan el envío de mails. Revisar antes de lanzar F7.42 y F7.90c |

## 10. Hallazgos de la auditoría y qué pasa con cada uno

| Hallazgo | Destino |
|---|---|
| HUE-01 correo invisible | F7.40 a F7.54 |
| HUE-02 cambios sin auditoría, SEC-04 | F7.55 a F7.60. Los valores antes y después de los cuatro casos de SEC-04 quedan fuera: el dueño decidió guardar sólo nombres |
| HUE-03 filtros por afectado | F7.55, F7.61, F7.62 |
| HUE-04 historial de roles | F7.64, F7.65 |
| HUE-05 y HUE-06a | Fuera: F2 (F2.18a, F2.18b, F2.20) |
| HUE-06b ficha completa, HUE-17 | V2: F7.94a a c, F7.98e |
| HUE-07, HUE-16, API-17 | Fuera: F7a |
| HUE-08 búsquedas sin resultado | V2: F7.97i, F7.98g, F7.99 |
| HUE-09 calendarios y reputación | F7.72 a F7.76. El síntoma de HOS-2070, el cron que falla siempre, ya no se reproduce: `calendar-sync-google.job.ts` cuenta aparte los que necesitan reconectar |
| HUE-10 y HUE-15 webhooks y salud | V2: F7.96a |
| HUE-11 historial de corridas | F7.77, F7.78 |
| HUE-12 y PAG-07 restaurar | F7.79 a F7.85. Para alojamientos, locales y experiencias no se reproduce (sección 6.8). Agregar Borrar donde no existe queda fuera: lo pide F5 |
| HUE-13 feature flags | Fuera: F3 |
| HUE-14 variables al panel | V2: sólo WhatsApp, F7.95a y b. El resto fuera: se cambian muy poco |
| HUE-18, API-23, API-28 | V2: F7.98a, F7.98b |
| API-16, PAG-01, PAG-02 | Fuera: F2 |
| API-18 costos de IA | V2: F7.97j |
| API-21 reputación y reseñas | Ocultar: F7.76. Conteo pendiente: F2 y F6. Restaurar reseñas borradas: fuera, no hay lista que las muestre |
| API-24, API-25, API-26, API-27 | V2: F7.98c, F7.98d, F7.98f, F7.98e |
| SEC-13 auditoría que se pierde | F7.56 y F7.56b: sin fila de intención no hay cambio |
| SEC-14 superficie e IP | F7.66. El aviso por mail al entrar al panel queda fuera |
| SEN-01, SEN-02, SEN-03, SEN-05 | Fuera: F0 y F1 |
| SEN-07 y SEN-08 | Fuera: son configuración de Sentry. SEN-06 (traducción lenta), fuera: rendimiento |
| Copia de seguridad del VPS | V2, dentro de F7.96a; necesita que el VPS deje un registro |

## 11. Issues existentes que absorbe

- **HOS-970** (correo a una persona, a un grupo, o automático): el MVP entrega el modo a un grupo en F7.92, pero no cierra el issue; lo cierra F7.93c (V2), que suma el automático. El modo a una persona ya existía. El issue decía depender de HOS-951 por las plantillas de la app: no aplica, porque el correo directo usa sus propias plantillas.
- **HOS-47** (Sentry en el panel): F7.70.
- **HOS-960** (resumen periódico): F7.96b, F7.96c y F7.96f, V2.
- **HOS-49** (Brevo en el panel): F7.96e, V2.

Relacionados que no se absorben: HOS-2960 (guardar "necesita reconectar"), HOS-2691 (baja desde Gmail), HOS-2754, HOS-2871, HOS-2684 (F6), HOS-15. Para cancelar: HOS-46.

## 12. Decisiones tomadas por default

1. Correo saliente usa los permisos de correo directo. `NOTIFICATION_VIEW` existe y no lo tiene ningún rol.
2. La auditoría la sigue viendo sólo SUPER_ADMIN, como dice la nota de `rolePermissions.seed.ts:718`. ADMIN no la ve. Lo mismo Errores y Corridas.
3. Los mails de verificación y de clave se registran, pero no se pueden reenviar: llevan enlaces de un solo uso.
4. Un mail reenviado usa los datos del original, aunque estén viejos. La pantalla avisa.
5. La auditoría se guarda 12 meses.
6. En el correo a un grupo, ante un corte se prefiere que a alguien no le llegue antes que le llegue dos veces.
7. Un correo de grupo por persona cada 7 días, 2000 por envío, 50 por minuto.
8. No se le escribe a cuentas con el mail sin verificar.
9. Pausar no existe: detener es definitivo.
10. Sentry se lee, no se resuelve desde el panel.
11. Los grupos iniciales son los diez de la sección 6.2.
12. Lugares, sponsors, atracciones y puntos de interés sólo los restaura SUPER_ADMIN: ADMIN no tiene ese permiso, ni el de borrarlos. No se cambia.

## 13. Decisiones pendientes del dueño

1. **¿Contar las búsquedas de visitantes sin cuenta?** (V2, F7.99; nada depende de ella.) Opciones: no; sí, sumando la cantidad de resultados al evento anónimo de Umami; sí, en nuestra base. Recomendada: la segunda.

La pregunta sobre qué hacer si no se puede guardar la auditoría se retiró: la regla aprobada, "todo cambio queda registrado", ya la contesta (F7.56b). Permitir cambios sin registro sería una excepción a esa regla y necesitaría que el dueño la pida.

Acciones que sólo puede hacer el dueño: activar los avisos nuevos en el webhook de Brevo, crear el token de Sentry y cargar las tres variables en Coolify.

## 14. Mapa AC a hoja

| Criterio | Hojas |
|---|---|
| AC-F7b-1.1 | F7.44, F7.45, F7.46 |
| AC-F7b-1.2 | F7.44, F7.46 |
| AC-F7b-1.3 | F7.40, F7.41, F7.44 |
| AC-F7b-1.4 | F7.40, F7.41, F7.44 |
| AC-F7b-1.5 | F7.41 |
| AC-F7b-1.6 | F7.42 |
| AC-F7b-1.7 | F7.44b, F7.45, F7.47 |
| AC-F7b-1.8 | F7.46 |
| AC-F7b-1.9 | F7.53 |
| AC-F7b-1.10 | F7.43 |
| AC-F7b-1.11 | F7.52 |
| AC-F7b-2.1 | F7.48, F7.49 |
| AC-F7b-2.2 | F7.48, F7.49 |
| AC-F7b-2.3 | F7.48, F7.49 |
| AC-F7b-2.4 | F7.48, F7.49 |
| AC-F7b-2.5 | F7.48 |
| AC-F7b-3.1 | F7.50, F7.51 |
| AC-F7b-3.2 | F7.50, F7.51 |
| AC-F7b-3.3 | F7.54 |
| AC-F7b-4.1 | F7.55, F7.56, F7.56b |
| AC-F7b-4.2 | F7.56 |
| AC-F7b-4.3 | F7.56 |
| AC-F7b-4.4 | F7.57 |
| AC-F7b-4.5 | F7.57, F7.59 |
| AC-F7b-4.6 | F7.58 |
| AC-F7b-4.7 | F7.60 |
| AC-F7b-4.8 | F7.56b |
| AC-F7b-5.1 | F7.55, F7.61, F7.62 |
| AC-F7b-5.2 | F7.61, F7.62 |
| AC-F7b-5.3 | F7.64, F7.65 |
| AC-F7b-5.4 | F7.66 |
| AC-F7b-5.5 | F7.63 |
| AC-F7b-6.1 | F7.68, F7.69, F7.70 |
| AC-F7b-6.2 | F7.68 |
| AC-F7b-6.3 | F7.68, F7.69, F7.70 |
| AC-F7b-6.4 | F7.69 |
| AC-F7b-6.5 | F7.71 |
| AC-F7b-6.6 | F7.67, F7.69, F7.70 |
| AC-F7b-7.1 | F7.72, F7.74 |
| AC-F7b-7.2 | F7.72 |
| AC-F7b-7.3 | F7.73, F7.74 |
| AC-F7b-7.4 | F7.73, F7.74 |
| AC-F7b-7.5 | F7.75 |
| AC-F7b-7.6 | F7.76 |
| AC-F7b-8.1 | F7.77 |
| AC-F7b-8.2 | F7.78 |
| AC-F7b-8.3 | F7.59 |
| AC-F7b-9.1 | F7.79, F7.80, F7.81, F7.82, F7.83, F7.84, F7.85 |
| AC-F7b-9.2 | F7.79, F7.80, F7.81, F7.82, F7.83, F7.84, F7.85 |
| AC-F7b-9.3 | F7.79, F7.80, F7.81, F7.82, F7.83, F7.84, F7.85 |
| AC-F7b-9.4 | F7.79, F7.80, F7.81, F7.82, F7.83, F7.84, F7.85 |
| AC-F7b-10.1 | F7.94a, F7.94b, F7.94c |
| AC-F7b-10.2 | F7.94a, F7.94b |
| AC-F7b-11.1 | F7.95a, F7.95b |
| AC-F7b-11.2 | F7.95a, F7.95b |
| AC-F7b-12.1 | F7.96d |
| AC-F7b-12.2 | F7.96e |
| AC-F7b-12.3 | F7.96a |
| AC-F7b-13.1 | F7.96c |
| AC-F7b-13.2 | F7.96b, F7.96f |
| AC-F7b-14.1 | F7.97, F7.97a, F7.97b, F7.97c, F7.97d, F7.97e, F7.97f, F7.97g, F7.97h, F7.97i, F7.97j, F7.97k, F7.97l, F7.97m |
| AC-F7b-14.2 | F7.97, F7.97a, F7.97b, F7.97c, F7.97d, F7.97e, F7.97f, F7.97g, F7.97h, F7.97i, F7.97j, F7.97k, F7.97l, F7.97m |
| AC-F7b-14.3 | F7.97a, F7.97b, F7.97c, F7.97d, F7.97e, F7.97f, F7.97g, F7.97h, F7.97i, F7.97j, F7.97k, F7.97l, F7.97m, F7.99 |
| AC-F7b-15.1 | F7.98a, F7.98b, F7.98c, F7.98d, F7.98e, F7.98f, F7.98g |
| AC-F7b-15.2 | F7.98c, F7.98d |
| AC-F7b-16.1 | F7.86, F7.87, F7.91 |
| AC-F7b-16.2 | F7.87, F7.91 |
| AC-F7b-16.3 | F7.89, F7.89b, F7.92 |
| AC-F7b-16.4 | F7.88b, F7.89, F7.89b, F7.92 |
| AC-F7b-16.5 | F7.88, F7.90a, F7.90e, F7.90c, F7.90d, F7.90b |
| AC-F7b-16.6 | F7.88, F7.89, F7.90a, F7.90b, F7.89b, F7.92 |
| AC-F7b-16.7 | F7.87, F7.89, F7.90d |
| AC-F7b-16.8 | F7.88b, F7.93a, F7.93b |
| AC-F7b-16.9 | F7.90a, F7.90e, F7.93d, F7.93b |
| AC-F7b-16.10 | F7.90e, F7.90c, F7.90d |
| AC-F7b-16.11 | F7.88b, F7.91 |
| AC-F7b-16.12 | F7.90f, F7.93b |
| AC-F7b-17.1 | F7.93c |
