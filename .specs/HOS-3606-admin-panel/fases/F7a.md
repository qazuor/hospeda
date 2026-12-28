# F7a. Páginas nuevas: la plata

Mitad de plata de la fase F7 de HOS-3606. La otra mitad (comunicaciones, observabilidad, auditoría) es F7b y usa claves desde F7.40.

Todo se verificó leyendo el código de `staging` en `f5a7901d57` el 26/12/2026. No se corrió nada: ni tests, ni consultas contra una base. Las consultas de esta spec están escritas contra los esquemas reales y cada hoja las tiene que probar.

## Objetivo y criterio de salida

El dueño hoy no puede contestar desde el panel cuántos suscriptores hay, cuánto paga cada uno, cuánto entra por mes ni quién debe. La lista de suscripciones existe pero no muestra montos, los cobros sólo se ven entrando de a una suscripción, y la página "Negocio" cuenta fichas, no plata.

La fase termina cuando, sin correr una consulta a mano:

1. se ve cuántos suscriptores hay por situación, cuánto paga cada uno, su último cobro y el próximo;
2. se ve qué se espera cobrar este mes, qué entró y qué viene en seis meses;
3. se ven todos los cobros, las pruebas que vencen, la conversión, el MRR con su movimiento, los impagos y las cuotas manuales;
4. las tres acciones manuales que hoy no tienen pantalla la tienen;
5. los números de las distintas pantallas coinciden entre sí sobre los mismos datos (F7.31).

## Alcance y fuera de alcance

**MVP** (F7.1 a F7.31, sin F7.21c): Suscriptores, Cobros, Pruebas, Impagos y pagos manuales, Resumen del negocio.

**V2** (F7.21c y F7.32a a F7.39d): montos del movimiento, recibos, exportar, cohortes y tendencia, foto diaria del MRR, canjes de promos, complementos activos, avisos de MercadoPago en la ficha, acuerdos comerciales.

**Fuera**:

- escribir en billing: todo es de lectura, salvo las tres acciones manuales, que usan endpoints que ya existen;
- acuerdos comerciales y sus pantallas: son de HOS-3258. Acá sólo se garantiza no romperlos;
- extender o reabrir una prueba, devolver, dar cortesías: ya existen, se enlaza a ellas;
- comisiones de MercadoPago, impuestos y facturación: no hay esos datos en la base;
- la bandeja de pendientes (F6) y el indicador de avisos de MercadoPago (F7b).

## Historias de usuario

- **US-F7a-1**. Como operador quiero que todos los números de plata del panel salgan de la misma cuenta, para que la lista, el mes y el resumen no se contradigan.
- **US-F7a-2**. Como operador quiero ver cuántos suscriptores hay y en qué estado está cada uno (en prueba, pagando, en gracia, impago, cancelado).
- **US-F7a-3**. Como operador quiero ver cuánto paga cada suscriptor, cuándo fue su último cobro y cuándo es el próximo, y poder filtrar y compartir esa vista.
- **US-F7a-4**. Como operador quiero saber cuánto espero cobrar por mes y cuánto entró de verdad.
- **US-F7a-5**. Como operador quiero ver todos los cobros (pagados, pendientes, fallidos, devueltos) sin entrar suscripción por suscripción.
- **US-F7a-6**. Como operador quiero ver qué pruebas vencen esta semana y cuántas terminaron en un pago.
- **US-F7a-7**. Como operador quiero un resumen del negocio con el ingreso mensual recurrente (MRR) y qué lo movió en el mes.
- **US-F7a-8**. Como operador quiero ver quién debe y qué cuotas manuales están abiertas, sin buscarlas una por una.
- **US-F7a-9**. Como operador quiero registrar, declarar impago o anotar una transferencia suelta desde el panel, porque hoy eso sólo se puede hacer llamando a la API a mano.
- **US-F7a-10**. (V2) Como operador quiero ver el recibo de un pago.
- **US-F7a-11**. (V2) Como operador quiero exportar las listas y ver tendencias y cohortes.
- **US-F7a-12**. (V2) Como operador quiero ver los canjes de promos, los complementos activos y los avisos de MercadoPago de una suscripción.
- **US-F7a-13**. (V2) Como operador quiero que los acuerdos comerciales entren en los mismos números, separados del resto.

## Criterios de aceptación

### US-F7a-1

- **AC-F7a-1.1**. Dado un conjunto de suscripciones PRINCIPAL y COMPLEMENTO (sin promo, con promo porcentual, con promo fija, con dos promos, con cambio de plan programado y con una migración de plan decidida), Cuando se calculan sus precios por lote, Entonces el monto de cada PRINCIPAL es idéntico al de `createCutExpectedAmountPolicy().expectedAmount({ purpose: { kind: 'AUTHORIZATION' } })` y el de cada COMPLEMENTO es `addon_product.price` de su instancia.
- **AC-F7a-1.2**. Dada una fila sin precio conocido (sin `billing_option_id`, sin instancia de complemento, o de una clase o método que el código no conoce), Cuando se calculan precios, Entonces la fila vuelve con `kind: 'UNPRICED'`, no suma cero en silencio, y toda respuesta con totales informa cuántas quedaron afuera en `unpricedCount`.
- **AC-F7a-1.3**. Dadas 200 suscripciones sin cambio programado ni migración decidida, Cuando se calculan sus precios, Entonces la cantidad de consultas a la base es constante (no crece con las filas).
- **AC-F7a-1.4**. Dado un pago acreditado el 31 a las 22:30 hora argentina (01:30 UTC del 1 del mes siguiente), Cuando se piden los números de cualquiera de los dos meses, Entonces el pago cuenta en el mes que termina, no en el siguiente.
- **AC-F7a-1.5**. Dada una cuenta interna (`users.is_internal_account`), Cuando se calcula cualquier número del negocio, Entonces no suma nunca; en una lista aparece sólo si se marca 'Incluir cuentas internas', también al buscar por texto, con la etiqueta 'Interna', y ahí cuenta en el total de páginas pero no en las tarjetas.
- **AC-F7a-1.6**. Dada una sucesión abierta con la suscripción nueva ya en ACTIVE y la anterior todavía viva, Cuando se calculan totales, Entonces sólo cuenta la nueva.
- **AC-F7a-1.7**. Dada una cuota manual registrada que cubre un período, Cuando se necesita su monto, Entonces sale del total congelado del recibo; si no hay, del precio de ese período; si tampoco, vuelve `null`, se informa en `withoutAmountCount` y en pantalla dice 'Sin datos', nunca $0.
- **AC-F7a-1.10**. Dada una cuota manual esperando pago o declarada impaga, Cuando se muestra, Entonces lleva el monto previsto de su período, el mismo que ve el cliente, rotulado 'Previsto'; no suma a lo cobrado, y si el precio no se conoce dice 'Sin datos'.
- **AC-F7a-1.8**. Dado un cobro creado en marzo, acreditado en abril y devuelto en mayo, Cuando se consultan los tres meses, Entonces marzo no lo cuenta, abril lo suma y mayo lo resta; un pago acreditado sin fecha confiable no entra en ningún mes y se informa como 'sin fecha confiable'.
- **AC-F7a-1.9**. Dada una transferencia suelta (registrada sin cubrir un período) o un cobro retenido por una marca, Cuando se calculan ingresos, último cobro o conversión, Entonces no cuenta como ingreso ni como pago; se muestra aparte como 'En revisión', y la transferencia 'sin monto'.

### US-F7a-2

- **AC-F7a-2.1**. Dado un cliente con varios títulos en una vertical, Cuando se calcula su situación, Entonces hay una sola fila por cliente y vertical, con la primera que aplique de: pagando, en gracia, sin precio conocido, impaga, en cortesía, pausada, baja programada, cortesía permanente, en prueba, sólo complementos, cancelada.
- **AC-F7a-2.2**. Dado un cliente que paga en dos verticales, Cuando se abre Suscriptores, Entonces suma 1 en cada vertical y 1 (no 2) en 'Clientes distintos que pagan'.
- **AC-F7a-2.3**. Dada una prueba TRIAL_ACTIVE con `ends_at` ya pasado (el cron todavía no corrió), Cuando se cuenta, Entonces no figura como 'en prueba'.
- **AC-F7a-2.4**. Dadas las tarjetas de Suscriptores, Cuando el operador toca una, Entonces la misma lista se filtra por esa situación y su total de resultados es igual al número de la tarjeta.
- **AC-F7a-2.5**. Dado que falla la lectura del resumen, Cuando se muestra la pantalla, Entonces las tarjetas dicen 'Sin datos' con 'Reintentar', nunca 0, y la lista de abajo sigue funcionando.

### US-F7a-3

- **AC-F7a-3.1**. Dado un suscriptor al que se le va a cobrar, Cuando se lista, Entonces muestra el monto del próximo cobro con descuentos, el ciclo, la fecha, lo que suman sus complementos recurrentes, y la fecha y el monto del último cobro acreditado.
- **AC-F7a-3.2**. Dado un suscriptor que no está pagando ni en gracia, Cuando se lista, se filtra o se ordena por próximo cobro, Entonces no tiene próximo cobro ('No se cobra') aunque la fila conserve una fecha vieja en `next_charge_at`.
- **AC-F7a-3.3**. Dados los filtros por vertical, situación, plan, ciclo, método y rango de próximo cobro, Cuando se aplican juntos, Entonces comparan contra los mismos valores que se muestran (con un cambio de ciclo programado, el ciclo del próximo cobro), y la lista y el total respetan todos.
- **AC-F7a-3.4**. Dado el orden por próximo cobro o por monto, en los dos sentidos, Cuando hay valores nulos o repetidos, Entonces los nulos van al final y ninguna fila se repite ni falta entre páginas.
- **AC-F7a-3.5**. Dada una lista filtrada, Cuando el operador copia la dirección y la abre en otra pestaña, Entonces ve los mismos filtros, orden y página.
- **AC-F7a-3.6**. Dada la lista, Cuando está cargando, vacía sin filtros, vacía por filtros o con error, Entonces se ven cuatro estados distintos; 'vacía por filtros' ofrece 'Limpiar filtros' y al cambiar de página se mantienen los datos anteriores.
- **AC-F7a-3.7**. Dada la ficha de una suscripción, Cuando se abre, Entonces muestra precio de lista, cada promo vigente con su código y los cobros que le quedan, monto del próximo cobro y último cobro, iguales a los de Suscriptores.

### US-F7a-4

- **AC-F7a-4.1**. Dado un mes, Cuando se pide lo cobrado, Entonces devuelve por separado bruto acreditado en el mes, devoluciones ejecutadas en el mes, contracargos perdidos en el mes y neto (= bruto - devoluciones - contracargos), sobre el mismo universo de pagos, más la cantidad.
- **AC-F7a-4.2**. Dado un pago con una devolución parcial en abril y un contracargo perdido en mayo, Cuando se consultan los meses, Entonces mayo resta sólo lo que quedaba sin devolver al cerrarse el contracargo, y una devolución posterior no cambia mayo.
- **AC-F7a-4.3**. Dado un pago PENDING o FAILED, o una devolución REQUESTED, CONFIRMED o FAILED, Cuando se calcula lo cobrado, Entonces no suma ni resta.
- **AC-F7a-4.4**. Dado un mes con suscripciones, cuotas manuales y complementos de una sola vez, Cuando se muestra lo cobrado, Entonces se ven los tres orígenes por separado y su suma es el bruto.
- **AC-F7a-4.5**. Dado el mes en curso, Cuando se pide lo esperado, Entonces devuelve ya cobrado de suscripciones, por cobrar (próximo cobro entre ahora y fin de mes) y atrasado (próximo cobro ya vencido, activa o en gracia), leídos en la misma foto de la base, y el total es la suma de los tres; las que no tienen precio conocido se cuentan aparte, sin sumar.
- **AC-F7a-4.6**. Dada una suscripción anual cuyo próximo cobro no cae en el mes, Cuando se calcula lo esperado, Entonces no aporta nada a ese mes (aunque sí aporta un doceavo al MRR).
- **AC-F7a-4.7**. Dada una promo a la que le quedan dos cobros, Cuando se proyectan seis meses de una suscripción mensual, Entonces los dos primeros cobros llevan descuento y los siguientes no.
- **AC-F7a-4.8**. Dado un ancla de día 30 o 31, también de noche en hora argentina, Cuando se proyecta, Entonces el primer cobro es exactamente `next_charge_at` y los siguientes son las fechas que da `billingPeriodEnd` (la misma cuenta que usa el cobro real), uno por ciclo.
- **AC-F7a-4.9**. Dado el resumen del negocio, Cuando se elige un mes pasado, Entonces se muestra lo cobrado de ese mes y no se muestra un 'esperado' inventado.

### US-F7a-5

- **AC-F7a-5.1**. Dados pagos de MercadoPago (de suscripción y de complemento de una vez) y cuotas manuales, Cuando se abre Cobros, Entonces están todos en una sola lista paginada, ordenada por fecha de acreditación o, si no se acreditó, de creación, con cliente, concepto, monto, estado y método; sin dueño conocido dice 'Sin cliente'.
- **AC-F7a-5.2**. Dado un cobro rechazado que MercadoPago todavía reintenta (PENDING con `rejection_observed_at`), Cuando se lista, Entonces dice 'Rechazado, en reintento' con el motivo, distinto de 'Pendiente' y de 'Fallido'.
- **AC-F7a-5.3**. Dado un cobro parcialmente devuelto, Cuando se lista, Entonces se ven el monto cobrado y el devuelto por separado.
- **AC-F7a-5.4**. Dado un cobro de suscripción, Cuando el operador toca el cliente, Entonces va a la ficha de esa suscripción; uno de complemento de una vez va a la ficha del cliente.
- **AC-F7a-5.5**. Dado un actor sin `BILLING_SUBSCRIPTION_INSPECT`, Cuando llama a cualquier endpoint de lectura de esta fase, Entonces recibe 403 `FORBIDDEN`, y sin sesión 401, antes de validar los parámetros.
- **AC-F7a-5.6**. Dado un cobro retenido o una transferencia suelta, Cuando se lista, Entonces dice 'En revisión' con enlace a Conciliación, y la transferencia dice 'Sin monto'.
- **AC-F7a-5.7**. Dado cualquier GET de esta fase, Cuando un actor autorizado manda un parámetro desconocido o inválido, Entonces recibe 400 `VALIDATION_ERROR`; con la consulta bien, 200 y un registro `BILLING_READ` con el actor.

### US-F7a-6

- **AC-F7a-6.1**. Dadas pruebas con distintos vencimientos, Cuando se filtra 'Vencen en 7 días', Entonces aparecen sólo las activas que vencen entre ahora y el final del séptimo día en hora argentina, primero la más próxima.
- **AC-F7a-6.2**. Dada una prueba sin reloj (`started_at` nulo: nació consumida porque el cliente ya pagaba o tenía un permiso), Cuando se listan o cuentan pruebas, Entonces no aparece ni en el numerador ni en el denominador.
- **AC-F7a-6.3**. Dado un mes, Cuando se pide la conversión, Entonces es pruebas terminadas en ese mes cuyo cliente tiene un período pago acreditado en esa vertical desde que empezó la prueba, dividido las terminadas en ese mes; con denominador 0 dice 'Sin datos', no 0%.
- **AC-F7a-6.4**. Dada una prueba convertida por una cortesía permanente, o cuyo cliente sólo tiene una transferencia suelta, Cuando se calcula la conversión a pago, Entonces cuenta como terminada y no como convertida.
- **AC-F7a-6.5**. Dada una fila de Pruebas, Cuando el operador la abre, Entonces va a la ficha del cliente, donde ya se puede extender o reabrir la prueba.

### US-F7a-7

- **AC-F7a-7.1**. Dadas una mensual de $10.000, una trimestral de $30.000, una semestral de $60.000 y una anual de $120.000, todas activas, Cuando se calcula el MRR, Entonces es exactamente $40.000.
- **AC-F7a-7.2**. Dadas tres anuales de $100.000, Cuando se calcula el MRR, Entonces se suma primero y se redondea una sola vez al final (2.500.000 centavos, no tres redondeos).
- **AC-F7a-7.3**. Dada una suscripción PAUSED, SUSPENDED, CANCEL_SCHEDULED o PENDING_AUTHORIZATION, Cuando se calcula el MRR, Entonces aporta 0; las que tienen baja programada se informan aparte como 'MRR que se va'.
- **AC-F7a-7.4**. Dado un cliente en cortesía o con cortesía permanente, Cuando se calcula el MRR, Entonces aporta 0 y se cuenta en 'Clientes sin cargo'.
- **AC-F7a-7.5**. Dada una suscripción con promo de 3 cobros y otra con promo para siempre, Cuando se calcula el MRR, Entonces las dos entran con descuento, y se informa aparte cuánto subiría el MRR cuando terminen las promos temporales.
- **AC-F7a-7.6**. Dado un complemento de una sola vez cobrado en el mes, Cuando se ve el resumen, Entonces figura en lo cobrado y no en el MRR.
- **AC-F7a-7.7**. Dado el resumen, Cuando se muestra el MRR, Entonces se ve separado en principales y complementos, por vertical y por plan, y debajo está escrito en una línea qué cuenta y qué no.
- **AC-F7a-7.8**. Dada la página Negocio, que F6 mudó a `/clientes/resumen`, Cuando se publica el resumen, Entonces la reemplaza en esa dirección: ya no hay cinco conteos de fichas ni la tarjeta de estado sin datos.
- **AC-F7a-7.9**. Dado un mes cubierto por la captura en vivo, Cuando se pide el movimiento, Entonces devuelve cuántas altas, reactivaciones, cambios de plan (mejora, rebaja, ciclo, migración), suspensiones, pausas, bajas programadas y bajas hubo, sin montos. Una suscripción que se cancela cuando ya estaba suspendida o en pausa no entra en las bajas: se cuenta aparte, como "Cancelaron estando suspendidos o en pausa" (decisión del dueño, 27/12/2026). Toda cancelación de un cliente se cuenta una sola vez, en uno de los dos números; no se cuentan las altas sin terminar (tampoco la que se activó y terminó con el primer cobro rechazado) ni las sucesiones concretadas.
- **AC-F7a-7.10**. Dado un cambio de plan por sucesión, aunque cierre en otro mes, Cuando se pide el movimiento, Entonces cuenta una vez como cambio y no como una baja más un alta. Sólo es un cambio si la suscripción nueva llegó a reemplazar a la anterior: mientras siga pendiente, o si termina abandonada o con el primer cobro rechazado, se cuenta la baja y no el cambio.
- **AC-F7a-7.11**. Dado un mes que empieza antes del primer hecho en vivo o hace más de 400 días, o con hechos sin traducir, fallados o en cuarentena, Cuando se pide el movimiento, Entonces responde sin cifras (`counts: null`) y la pantalla dice 'Sin datos', nunca ceros.
- **AC-F7a-7.12**. (V2) Dado un alta de $10.000 y un cambio de precio posterior, Cuando se pide el movimiento con montos, Entonces el alta sigue valiendo $10.000: el precio es el del instante del hecho.

### US-F7a-8

- **AC-F7a-8.1**. Dadas suscripciones en gracia, suspendidas o activas con el cobro atrasado, Cuando se abre Impagos, Entonces se ve cliente, plan, monto del período, desde cuándo y, en gracia, cuándo se suspende; el filtro 'Atrasado' da las mismas suscripciones que cuenta 'Atrasado' del resumen, y la suma de sus montos conocidos coincide; una sin precio aparece en los dos lados con 'Sin datos'.
- **AC-F7a-8.2**. Dadas cuotas manuales abiertas, Cuando se abre Pagos manuales, Entonces se ve cliente, período, monto (previsto si está abierta), vencimiento y estado, con filtro por estado.
- **AC-F7a-8.3**. Dada una fila de cualquiera de las dos pestañas, Cuando el operador la abre, Entonces llega a la ficha de esa suscripción; desde Pagos manuales, directo a la sección de cuotas.
- **AC-F7a-8.4**. Dadas las dos listas, Cuando una falla, Entonces la otra pestaña sigue funcionando y la que falla muestra error con 'Reintentar'.

### US-F7a-9

- **AC-F7a-9.1**. Dada una cuota AWAITING y un actor con `BILLING_REGISTER_MANUAL_PAYMENT`, Cuando elige 'Registrar pago', Entonces ve primero el efecto y la fecha del próximo cobro que devuelve la vista previa, y sólo al confirmar se registra.
- **AC-F7a-9.2**. Dada una cuota AWAITING de una suscripción en gracia y un actor con `BILLING_DECLARE_MANUAL_UNPAID`, Cuando elige 'Declarar impaga', Entonces se le avisa que la suscripción se suspende y sólo al confirmar se ejecuta.
- **AC-F7a-9.3**. Dada una transferencia sin cuota abierta, Cuando elige 'Anotar transferencia suelta', Entonces ve qué marca se va a abrir y, al confirmar, un enlace a Conciliación; si hay una cuota esperando pago se le ofrece registrarla, si es una impaga de una suspendida se le ofrece el pago tardío, y en los demás casos se le explica por qué no se puede.
- **AC-F7a-9.4**. Dado cualquier rechazo tipado de la API (incluida la carrera `LOST_RACE`), Cuando ocurre, Entonces se ve un mensaje en español propio de ese motivo, lo escrito no se pierde y la lista se vuelve a leer.
- **AC-F7a-9.5**. Dado un actor sin el permiso de la acción (hoy un ADMIN), Cuando abre la ficha, Entonces ve las cuotas y no ve el botón; si igual llama a la API, recibe 403.
- **AC-F7a-9.6**. Dada una confirmación en curso, Cuando el operador hace doble clic, Entonces sale un solo pedido.
- **AC-F7a-9.7**. Dado cualquiera de los tres POST, Cuando termina, Entonces la auditoría del panel guarda actor, suscripción, acción, resultado y los nombres de los campos enviados: `proofRef` al registrar o anotar una transferencia si se cargó un comprobante, ninguno al declarar impaga; nunca el comprobante.

### US-F7a-10

- **AC-F7a-10.1**. (V2) Dado un pago con recibo, Cuando se abre la ficha de la suscripción, Entonces se ve número, fecha y total; uno sin recibo dice 'Sin recibo'.
- **AC-F7a-10.2**. (V2) Dado un recibo, Cuando un operador con permiso pide el PDF, Entonces lo abre y queda registrado; uno que no existe responde 404.

### US-F7a-11

- **AC-F7a-11.1**. (V2) Dada una lista filtrada de hasta 10.000 filas, Cuando se exporta, Entonces el CSV tiene las mismas filas, montos con decimales y fechas argentinas, y ninguna celda se ejecuta como fórmula; con más de 10.000 no se genera y se pide acotar el filtro. Se audita actor, origen, cantidad y nombres de filtros, nunca el texto buscado.
- **AC-F7a-11.2**. (V2) Dado un trimestre de altas, Cuando se abre Cohortes, Entonces se ve qué porcentaje seguía pagando a 1, 3, 6 y 12 meses.
- **AC-F7a-11.3**. (V2) Dada la foto diaria del MRR, Cuando se abre la tendencia, Entonces la serie sale de lo guardado cada día y no se recalcula hacia atrás.

### US-F7a-12

- **AC-F7a-12.1**. (V2) Dado un código de promo, Cuando se abre su detalle, Entonces se ve quién lo canjeó, cuándo y cuántos cobros le quedan.
- **AC-F7a-12.2**. (V2) Dados complementos activos, Cuando se abre su lista, Entonces se ve dueño, producto, vencimiento y si es recurrente o de una vez.
- **AC-F7a-12.3**. (V2) Dada una suscripción, Cuando se abre su ficha, Entonces se ven los avisos de MercadoPago recibidos y la última pasada de conciliación, sin mostrar datos de tarjeta ni el cuerpo crudo.

### US-F7a-13

- **AC-F7a-13.1**. (V2) Dado un acuerdo con un pagador y tres hijas, Cuando se calculan MRR, esperado, cobrado y suscriptores, Entonces la plata cuenta una sola vez por el pagador, bajo 'Acuerdos', y las tres hijas aportan 0 y dicen 'Por acuerdo'.
- **AC-F7a-13.2**. (V2) Dada una prueba cuyo cliente pasó a una suscripción hija de un acuerdo, Cuando se calcula la conversión, Entonces cuenta como convertida sólo si el pagador tiene un período acreditado después de sumarla.

## Diseño funcional

Todas las pantallas usan el molde a medida de F5.44: cargando, con datos, vacía, con error. "Vacía por filtros" ofrece "Limpiar filtros". Los filtros van en la dirección. Un dato que no se pudo leer o que no se conoce dice "Sin datos", nunca 0. Textos sólo en castellano.

Las direcciones son las que reserva el mapa de F6, y las entradas van en su menú (`sidebars/clientes.ts`):

| Pantalla | Dirección |
|---|---|
| Suscriptores | `/clientes/suscriptores` |
| Cobros | `/clientes/cobros` |
| Pruebas | `/clientes/pruebas` |
| Impagos y pagos manuales | `/clientes/pagos-manuales` |
| Resumen del negocio | `/clientes/resumen` |

`/clientes/suscripciones`, la lista de soporte, sigue existiendo: encuentra cualquier suscripción, también las viejas. Suscriptores muestra clientes. La ficha es una sola, `/clientes/suscripciones/$subscriptionId`. El correo de cuota impaga que apunta a ella (`manual-installment-unpaid.tsx:75-80`) no cambia de destino hasta que se muda la ficha: F6.1d lo pasa al mapa `ADMIN_PANEL_PATHS`, que arranca con las direcciones de hoy, y F6.9b cambia ese mapa en el mismo PR que muda la pantalla.

### D1. Suscriptores (`/clientes/suscriptores`)

Arriba, "Clientes que pagan" y una tarjeta por situación: Pagando, En gracia, Impagos, En cortesía, En pausa, Con baja programada, Cortesía permanente, En prueba, Sólo complementos, Cancelados, y "Sin precio conocido" si hay. Cada una filtra la misma lista, y el total coincide porque las dos salen de la misma cuenta. Debajo: "Un cliente cuenta una vez por vertical" y "Altas sin terminar: n".

La lista: Cliente, Vertical, Situación, Plan, Paga, Próximo cobro, Último cobro, Método. "Paga" dice "$8.000 por mes", con "$10.000" tachado si hay descuento, y "+ $2.000 en complementos".

- Vacía: "Todavía no hay suscriptores." Vacía por filtros: "Ningún suscriptor coincide con estos filtros."
- Sin cobro previsto: "No se cobra".
- Las cuentas internas aparecen sólo con "Incluir cuentas internas", también al buscar. Si una búsqueda no encuentra nada, el vacío lo ofrece.

La ficha de la suscripción suma los mismos valores y las promos vigentes con los cobros que les quedan.

### D2. Cobros (`/clientes/cobros`)

Fecha, Cliente, Concepto, Monto, Estado, Método. Estados: Pagado, Devuelto en parte, Devuelto, Contracargo, Pendiente, "Rechazado, en reintento", Fallido, Esperando pago (manual), Declarada impaga (manual). Etiqueta "En revisión" para un cobro retenido o una transferencia suelta ("Sin monto"). Vacía: "Todavía no hay cobros."

### D3. Pruebas (`/clientes/pruebas`)

Arriba, conversión de los últimos seis meses: terminadas, pagaron, porcentaje. Abajo, la lista, que abre en "Vencen en 7 días". Vacía: "Ninguna prueba vence en los próximos 7 días."

### D4. Resumen del negocio (`/clientes/resumen`, reemplaza a la página Negocio)

Tres secciones que cargan por separado:

1. **Ingreso mensual (MRR)**: total, principales y complementos, por vertical y plan, lo que se va, lo que suben las promos al terminar, clientes sin cargo.
2. **Plata del mes**, con selector de mes: esperado, cobrado, por cobrar, atrasado, devuelto, contracargos, neto. Aparte, lo que está en revisión y lo acreditado sin fecha confiable. Y la proyección de seis meses.
3. **Qué cambió este mes**: cuántas altas, reactivaciones, cambios de plan, suspensiones, pausas y bajas. Aparte de las bajas, "Cancelaron estando suspendidos o en pausa". Sólo cantidades; sin historia completa, "Sin datos".

### D5. Impagos y pagos manuales (`/clientes/pagos-manuales`)

Dos pestañas. Impagos: "En gracia, se suspende en 3 días", "Suspendida" o "Cobro atrasado". Pagos manuales: cuotas esperando pago por defecto. Vacías: "Nadie debe hoy." y "No hay cuotas esperando pago."

### D6. Acciones manuales en la ficha

Sección "Pagos manuales", sólo si se paga a mano. Cada acción muestra primero la vista previa de la API y después confirma:

- **Registrar pago**: "Al registrar, la suscripción queda activa. Próximo cobro: 5 de febrero."
- **Declarar impaga**: "La suscripción se suspende ahora y al cliente se le avisa."
- **Anotar transferencia suelta**: "No cambia el servicio: abre un caso en Conciliación. No cuenta como ingreso hasta resolverse."

## Diseño técnico

### T0. Dónde va cada cosa

- Servicios nuevos en `packages/service-core/src/services/billing/insights/`, exportados de a uno en `packages/service-core/src/services/index.ts` (no hay índice de billing).
- Endpoints nuevos en `apps/api/src/routes/billing-insights/admin/`, montados en `/api/v1/admin/billing-insights`. No van bajo `/billing-subscription` porque `GET /{subscriptionId}` se comería cualquier ruta de una palabra.
- La base común es F7.26: router, rechazo de parámetros desconocidos y auditoría de lectura. Ningún endpoint depende de otro que no consume.
- Pantallas en `apps/admin/src/features/billing-insights/`; lo de la ficha, en `features/billing-subscriptions/`.
- `apps/api/route-manifest.json` es generado: cada hoja lo regenera después de traer `staging`, sin resolver conflictos a mano.

| Endpoint (GET) | Servicio | Ruta |
|---|---|---|
| `/billing-insights/subscribers`, `/subscribers/summary` | F7.5, F7.6 | F7.7 |
| `/billing-insights/collected?month=` | F7.11a | F7.11b |
| `/billing-insights/expected`, `/projection` | F7.12, F7.13a | F7.13b |
| `/billing-insights/charges` | F7.14b | F7.15 |
| `/billing-insights/trials`, `/trials/conversion` | F7.17, F7.18a | F7.18b |
| `/billing-insights/mrr` | F7.4 | F7.20 |
| `/billing-insights/movement?month=` | F7.21a | F7.21b |
| `/billing-insights/unpaid` | F7.25a | F7.25b |
| `/billing-subscription/{id}/overview` (extendido) | F7.10a | F7.10a |

**Permisos**. Lectura: `BILLING_SUBSCRIPTION_INSPECT` (ya lo tienen SUPER_ADMIN y ADMIN, `packages/seed/src/required/rolePermissions.seed.ts:390,837`), así que no hay migración de permisos. Acciones: `BILLING_REGISTER_MANUAL_PAYMENT` y `BILLING_DECLARE_MANUAL_UNPAID`, hoy sólo de SUPER_ADMIN (`:398-399`). No cambian.

**Parámetros desconocidos**. `createAdminListRoute` ya los rechaza. `createAdminRoute` no: arma un `z.object` que los descarta en silencio (`apps/api/src/utils/route-factory.ts:204-210`). F7.26 agrega una opción apagada por defecto, así ninguna ruta existente cambia sin pedirlo. La única que la enciende es la ficha, en F7.10a.

**Errores** (`apps/api/docs/error-contract.md`): 401 sin sesión, 403 sin permiso, 400 `VALIDATION_ERROR` por parámetro inválido o desconocido, en ese orden. Un mes sin datos responde 200.

**Auditoría**. Cada lectura registra `BILLING_READ` con el actor. Las tres acciones manuales ya emiten `BILLING_MUTATION`, sin los nombres de los campos; eso lo pone F7.56 (F7b) en la fábrica de rutas, para todas. F7.28c declara la entidad y la acción de cada POST de pago manual y lo prueba; F7.28b, F7.29 y F7.30 van después. Se guardan los nombres de los campos enviados: `proofRef` si vino, y ninguno al declarar impaga, que no recibe cuerpo.

### T1. El monto de una suscripción

Un solo número para Suscriptores, MRR, esperado, proyección e impagos: **lo que se le va a cobrar la próxima vez**. Es el resultado que ya calcula `expectedAmount` con propósito `AUTHORIZATION` (`packages/service-core/src/services/billing/reconciliation/sweep/comparisons/expected-amount.ts:195`): opción de cobro anclada, cambio programado o migración decidida, menos promos vivas. Esa función hace de tres a seis consultas por fila; F7.1 agrega la versión por lote, con una prueba de paridad que impide que se separen.

- Un complemento recurrente vale `addon_product.price` con su `cycle`.
- Lo que no tiene precio conocido se informa como tal. Es una lista blanca a propósito: la clase `ACUERDO` y el método `AGREEMENT` que trae HOS-2211 caen ahí sin romper ni sumar mal.

### T2. A quiénes se cuenta

- Afuera las cuentas internas (`users.is_internal_account`), igual que las estadísticas de usuarios.
- Afuera `class = 'LAPIDA'`.
- Durante una sucesión (cambio de plan con suscripción nueva), afuera la vieja si la nueva ya cobra.
- Adentro las cuentas borradas con suscripción viva: se siguen cobrando.

**Zona horaria**. Un mes es `[monthStart, nextMonthStart)` de `getLocalMonthWindow` (`packages/utils/src/local-day.ts:400`), en America/Argentina/Buenos_Aires. En las consultas de abajo, `:desde` y `:hasta` son esos dos instantes y `:ahora` el reloj inyectado. No se usa `DATE_TRUNC` sobre la columna: impide usar un índice y depende de la zona de la sesión.

Todas las consultas de números usan esta base. Las listas, sólo si se pide 'Incluir cuentas internas', la usan sin la condición `is_internal_account = false`:

```sql
WITH base AS (
  SELECT s.*
  FROM subscription s
  JOIN users u ON u.id = s.user_id
  WHERE s.class <> 'LAPIDA'
    AND u.is_internal_account = false
    AND NOT EXISTS (
      SELECT 1 FROM subscription n
      WHERE n.succeeds_id = s.id AND n.status IN ('ACTIVE','GRACE_PERIOD'))
)
```

### T3. El monto de un pago manual

`manual_payment` no guarda importe. Hay tres casos:

- **Cuota que cubre un período** (tiene su `covered_period`): total congelado del recibo (`receipt.data_snapshot -> 'amounts' ->> 'totalMinor'`); si no hay, el precio de ese período; si tampoco, "sin monto". Nunca 0.
- **Transferencia suelta** (`entry = 'UNALLOCATED'`): no cubre nada y nadie anotó cuánto era. No es ingreso ni conversión: "En revisión, sin monto".
- **Cuota abierta o declarada impaga**: todavía no cubre nada. Lleva el monto PREVISTO de su período, el mismo cálculo que ya ve el cliente (`apps/api/src/routes/billing-subscription/read-own-manual-installments.ts:74-91`). Se rotula "Previsto" y nunca suma a lo cobrado.

### T5. Cuándo entró un pago

`payment.fact_at` es la fecha de creación en MercadoPago (`record-charge-fact.service.ts:171`), no la de acreditación. Un cobro creado en marzo puede entrar en abril. La fecha que vale, por origen:

| Origen | Instante de acreditación |
|---|---|
| Tarjeta, suscripción o complemento | `receipt.issued_at`: el recibo se emite en la transacción que acredita, siempre, cubra o no un período (`credit-payment.service.ts:145-160,316-322`) |
| Complemento de una vez | igual |
| Tarjeta sin recibo | `covered_period.credited_at` |
| Cuota manual que cubre | `manual_payment.registered_at` (el mismo instante que `credited_at`) |
| Ninguno de los anteriores | sin fecha confiable: se informa aparte, no entra en ningún mes, y nunca se usa la de creación |

**En revisión**, con su propia fecha y fuera del bruto: los cobros retenidos por una marca (`heldByPageChargeMark`; nacen SUCCEEDED pero nunca se acreditan) y las transferencias sueltas. Un cobro duplicado de tarjeta sí se acreditó: cuenta en el bruto hasta que se devuelva.

**De quién es**. Se excluye sólo lo que es de una cuenta interna. Un pago sin dueño resoluble es plata que entró: cuenta, y dice "Sin cliente". Devoluciones y contracargos siguen la misma regla que el pago al que ajustan.

```sql
-- eventos: una fila por pago; T5 es la única que decide esto
SELECT p.id, 'PROVIDER' AS origen, p.subscription_id, p.addon_instance_id, u.id AS user_id,
  p.amount, p.status, p.fact_at AS creado,
  coalesce(r.issued_at, c.credited_at) AS acreditado,
  CASE WHEN retenido(p.id) THEN 'IN_REVIEW'   -- heldByPageChargeMark
       WHEN p.status NOT IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED','CHARGED_BACK') THEN 'NOT_CREDITED'
       WHEN coalesce(r.issued_at, c.credited_at) IS NULL THEN 'UNDATED'
       ELSE 'CREDITED' END AS bucket
FROM payment p
LEFT JOIN subscription s ON s.id = p.subscription_id
LEFT JOIN addon_instance i ON i.id = p.addon_instance_id
LEFT JOIN users u ON u.id = coalesce(s.user_id, i.owner_id)
LEFT JOIN LATERAL (SELECT min(issued_at) AS issued_at FROM receipt WHERE payment_id = p.id) r ON true
LEFT JOIN LATERAL (SELECT min(credited_at) AS credited_at FROM covered_period WHERE payment_id = p.id) c ON true
WHERE u.is_internal_account IS NOT TRUE
UNION ALL
SELECT m.id, 'MANUAL', m.subscription_id, NULL, u.id, NULL, m.status, m.created_at,
  CASE WHEN m.status = 'REGISTERED' THEN m.registered_at END,
  CASE WHEN m.status <> 'REGISTERED' THEN 'NOT_CREDITED'
       WHEN EXISTS (SELECT 1 FROM covered_period c WHERE c.manual_payment_id = m.id) THEN 'CREDITED'
       ELSE 'IN_REVIEW' END
FROM manual_payment m
JOIN subscription s ON s.id = m.subscription_id
LEFT JOIN users u ON u.id = s.user_id
WHERE u.is_internal_account IS NOT TRUE;
```

### M1. MRR

**En palabras**: la suma de lo que pagan por mes las suscripciones activas y en gracia, con descuentos aplicados. Un plan anual cuenta un doceavo, uno semestral un sexto, uno trimestral un tercio. Se suma todo llevado a un año, en centavos enteros, y se divide por doce una sola vez.

| Caso | Qué pasa |
|---|---|
| Promo temporal o para siempre | Entra con descuento. Aparte se informa cuánto sube cuando terminan las temporales |
| Cortesía (PAUSED) y cortesía permanente (`courtesy_grant`, `permanent_grant`) | 0, y se cuenta en "Clientes sin cargo" |
| Baja programada | 0, y su monto se informa como "Se va" |
| Impaga (SUSPENDED), alta sin terminar | 0 |
| En gracia | Entra: todavía se le está cobrando |
| Recién activada, sin ningún período pago | Entra, y se informa cuántas son |
| Complemento recurrente | Entra, en su propio renglón |
| Complemento de una vez | No entra; está en lo cobrado del mes |
| Prueba | 0 |
| Devolución o contracargo | No cambia el MRR: cambia lo cobrado |

```sql
-- precio.amount_minor lo resuelve T1 (sin promos sería billing_option.amount)
SELECT round(sum(precio.amount_minor::numeric *
         CASE precio.cycle WHEN 'monthly' THEN 12 WHEN 'quarterly' THEN 4
                           WHEN 'semiannual' THEN 2 WHEN 'annual' THEN 1 END) / 12) AS mrr_minor
FROM base b
JOIN precio ON precio.subscription_id = b.id
WHERE b.status IN ('ACTIVE','GRACE_PERIOD');

-- precio, versión SQL sin promos ni cambios programados, para controlar a mano
SELECT s.id, o.amount, o.cycle FROM subscription s
  JOIN billing_option o ON o.id = s.billing_option_id WHERE s.class = 'PRINCIPAL'
UNION ALL
SELECT s.id, p.price, p.cycle FROM subscription s
  JOIN addon_instance i ON i.complement_subscription_id = s.id
  JOIN addon_product p ON p.id = i.product_id WHERE s.class = 'COMPLEMENTO';
```

La suma de promos se hace en código (`composePromoAmount`), porque los descuentos se aplican en un orden y con redondeos propios que no hay que repetir en SQL.

### M2. Suscriptores por situación

**En palabras**: la unidad es un cliente en una vertical. Si tiene más de un título ahí, vale el primero de: pagando, en gracia, sin precio conocido, impaga, en cortesía, pausada, baja programada, cortesía permanente, en prueba, sólo complementos, cancelada. "Clientes que pagan" cuenta personas distintas. Un alta sin terminar (PENDING_AUTHORIZATION, ABANDONED, CHARGE_DECLINED) no es un suscriptor.

Es un contrato compartido (`SUBSCRIBER_SITUATIONS`, F7.5): tarjetas, filtro, lista y totales salen de `readSubscriberPopulation`.

```sql
-- para controlar a mano; "sin precio" (3) sale de T1
SELECT user_id, vertical, min(prioridad) AS situacion FROM (
  SELECT b.user_id, b.vertical,
    CASE b.status WHEN 'ACTIVE' THEN 1 WHEN 'GRACE_PERIOD' THEN 2 WHEN 'SUSPENDED' THEN 4
      WHEN 'PAUSED' THEN CASE WHEN EXISTS (SELECT 1 FROM subscription_pause c
          WHERE c.subscription_id = b.id AND c.actual_end_at IS NULL AND c.reason = 'COURTESY')
        THEN 5 ELSE 6 END
      WHEN 'CANCEL_SCHEDULED' THEN 7 WHEN 'CANCELLED' THEN 11 END AS prioridad
  FROM base b
  WHERE b.class = 'PRINCIPAL'
    AND b.status NOT IN ('PENDING_AUTHORIZATION','ABANDONED','CHARGE_DECLINED')
  UNION ALL
  SELECT b.user_id, b.vertical, 10 FROM base b
  WHERE b.class = 'COMPLEMENTO' AND b.status IN ('ACTIVE','GRACE_PERIOD')
  UNION ALL
  SELECT g.beneficiary_user_id, v.vertical, 8 FROM permanent_grant g
    JOIN permanent_grant_vertical v ON v.permanent_grant_id = g.id
    JOIN users u ON u.id = g.beneficiary_user_id AND u.is_internal_account = false
  WHERE g.revoked_at IS NULL
  UNION ALL
  SELECT t.user_id, t.vertical, 9 FROM trial t
    JOIN users u ON u.id = t.user_id AND u.is_internal_account = false
  WHERE t.status = 'TRIAL_ACTIVE' AND t.ends_at > :ahora
) x GROUP BY user_id, vertical;
```

### M3. Próximo y último cobro

**Próximo cobro**: monto, ciclo y fecha efectivos, sólo en ACTIVE y GRACE_PERIOD. Con un cambio de ciclo programado se muestra, se filtra y se ordena por el del próximo cobro, no por el anclado. En los demás estados `next_charge_at` puede conservar una fecha vieja: no hay próximo cobro, tampoco para el filtro.

**Último cobro**: el evento acreditado más nuevo de la suscripción según T5. Una transferencia suelta o un cobro retenido no lo son.

```sql
SELECT DISTINCT ON (subscription_id) subscription_id, acreditado, amount
FROM eventos WHERE subscription_id = ANY(:ids) AND bucket = 'CREDITED'
ORDER BY subscription_id, acreditado DESC, id DESC;
```

### M4. Cobrado en un mes

**En palabras**: *bruto* es todo pago acreditado en el mes, según T5. *Devuelto* es lo que se devolvió de verdad ese mes, aunque el pago sea de otro. *Contracargos perdidos* son los que se cerraron en contra ese mes, por lo que quedaba sin devolver en ese momento. *Neto* es bruto menos las otras dos. Lo que está en revisión y lo que no tiene fecha confiable se muestra aparte.

```sql
SELECT CASE WHEN origen = 'MANUAL' THEN 'manual'
            WHEN addon_instance_id IS NULL THEN 'subscriptions' ELSE 'oneTimeAddons' END AS parte,
       sum(amount), count(*)            -- el monto manual lo pone T3
FROM eventos
WHERE bucket = 'CREDITED' AND acreditado >= :desde AND acreditado < :hasta
GROUP BY 1;

SELECT sum(r.amount) FROM refund r
JOIN eventos e ON e.id = coalesce(r.payment_id, r.manual_payment_id) AND e.bucket = 'CREDITED'
WHERE r.status = 'EXECUTED' AND r.executed_at >= :desde AND r.executed_at < :hasta;

SELECT sum(monto) FROM (
  SELECT DISTINCT ON (e.id) k.lifted_at,
    e.amount - coalesce((SELECT sum(r.amount) FROM refund r
      WHERE r.payment_id = e.id AND r.status = 'EXECUTED' AND r.executed_at <= k.lifted_at), 0) AS monto
  FROM reconciliation_mark k
  JOIN reconciliation_mark_payment kp ON kp.mark_id = k.id
  JOIN eventos e ON e.id = kp.payment_id AND e.bucket = 'CREDITED'
  WHERE k.reason = 'CONTRACARGO' AND k.chargeback_outcome = 'UPHELD'
  ORDER BY e.id, k.lifted_at
) x WHERE lifted_at >= :desde AND lifted_at < :hasta;
```

El bruto no se achica al devolver. No se usa `payment.refunded_amount`: es el valor de hoy, no el del cierre. Hoy ningún código escribe `payment.status = 'CHARGED_BACK'`; los contracargos viven en las marcas. Las devoluciones anteriores a la migración 0266 tienen fecha aproximada, y la respuesta dice cuántas son.

### M5. Esperado y proyección

**En palabras**: *esperado del mes* es lo ya cobrado de suscripciones, más lo que vence desde ahora hasta fin de mes, más lo atrasado. Un anual sólo aparece en el mes en que se cobra. Una baja programada, una pausada y una suspendida no aportan. Las tres partes se leen en una misma foto de la base (transacción de sólo lectura, `repeatable read`). *Atrasado* son las mismas suscripciones que el filtro de Impagos: la cantidad incluye las que no tienen precio conocido, que no suman y se informan aparte.

```sql
SELECT CASE WHEN b.next_charge_at < :ahora THEN 'atrasado' ELSE 'por_cobrar' END AS parte,
       sum(precio.amount_minor), count(*) AS todas,
       count(*) FILTER (WHERE precio.amount_minor IS NULL) AS sin_precio
FROM base b LEFT JOIN precio ON   -- precio: el resultado de T1 precio.subscription_id = b.id
WHERE b.status IN ('ACTIVE','GRACE_PERIOD') AND b.next_charge_at < :hasta
GROUP BY 1;
```

**Proyección**: mes en curso y cinco más. El primer cobro es `next_charge_at`; los siguientes se encadenan con `billingPeriodEnd`, la misma cuenta (en UTC) que usa el cobro real, y las promos terminan cuando se agotan. Supone que nadie se da de alta ni de baja, y la pantalla lo dice.

### M6. Cobros

Es `eventos` de T5, sin volver a decidir qué cuenta, ordenado por `coalesce(acreditado, creado) DESC, id DESC` y paginado en la base.

| Estado mostrado | Condición |
|---|---|
| Pagado | SUCCEEDED, o cuota REGISTERED |
| Devuelto en parte / Devuelto | PARTIALLY_REFUNDED / REFUNDED, o devoluciones ejecutadas de una cuota |
| Contracargo | CHARGED_BACK, o marca CONTRACARGO levantada con UPHELD |
| Rechazado, en reintento | PENDING con `rejection_observed_at` |
| Pendiente / Fallido | PENDING sin rechazo / FAILED |
| Esperando pago / Declarada impaga | cuota AWAITING / DECLARED_UNPAID |

`rejection_observed_at` queda escrito aunque después el pago se apruebe: sólo se mira en PENDING. "En revisión" y "Sin fecha confiable" son etiquetas que se suman al estado.

### M7. Pruebas y conversión

**En palabras**: de las pruebas que terminaron en el mes, qué parte tiene un período pago del mismo cliente en la misma vertical, acreditado desde que empezó la prueba. `covered_period` sólo tiene períodos pagados: una cortesía, una transferencia suelta o un cobro retenido no dejan fila. No se usa `TRIAL_CONVERTED`, que también se pone por una cortesía. Las pruebas sin reloj (`started_at` nulo) nunca corrieron: no cuentan.

```sql
SELECT t.vertical, count(*) AS terminadas,
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM subscription s JOIN covered_period c ON c.subscription_id = s.id
    WHERE s.user_id = t.user_id AND s.vertical = t.vertical AND s.class = 'PRINCIPAL'
      AND c.credited_at >= t.started_at)) AS pagaron
FROM trial t JOIN users u ON u.id = t.user_id AND u.is_internal_account = false
WHERE t.started_at IS NOT NULL
  AND t.ends_at >= :desde AND t.ends_at < least(:hasta, :ahora)
GROUP BY t.vertical;
```

### M8. Movimiento del mes

**En palabras**: cuántas altas, reactivaciones, cambios de plan, suspensiones, pausas y bajas hubo. En el MVP, sólo cantidades: el hecho de cambio de estado trae `from` y `to`, no el precio de ese día, y valuarlo con el precio de hoy mentiría después de un aumento. Los montos son V2 (F7.21c).

`subscription` guarda sólo el estado actual. La historia está en `integration_event` (HOS-2780): un trigger anota el cambio en `integration_fact` y un cron lo traduce, aunque el envío externo esté apagado.

Una cancelación se cuenta según el estado que dejó (decisión del dueño, 27/12/2026):

| Estado que dejó | Se cuenta en |
|---|---|
| `ACTIVE`, `GRACE_PERIOD`, `CANCEL_SCHEDULED` | Bajas |
| `SUSPENDED`, `PAUSED` | "Cancelaron estando suspendidos o en pausa" |
| `PENDING_AUTHORIZATION` | No se cuenta: es un alta que no terminó |

No es una baja la de quien fue reemplazado ni la de una sucesora que se corta antes de reemplazar a nadie, que conserva su `succeeds_id`: el cliente sigue con la anterior.

`succeeded_by_id` no alcanza para decir que hubo reemplazo: la sucesión se cierra también con la nueva todavía pendiente. Hay reemplazo si las dos arrancaron, es decir, si ninguna está en `PENDING_AUTHORIZATION`, `ABANDONED` ni `CHARGE_DECLINED`:

- Si la nueva no arrancó, la cancelación de la anterior se cuenta según la tabla y no hay cambio de plan. Mientras la nueva siga pendiente es una baja; si después se activa, pasa a ser un cambio de plan en el mes del cierre.
- Si la que no arrancó es la anterior, la nueva es un alta y no un cambio de plan.

Un alta que terminó en `CHARGE_DECLINED` no se cuenta como alta, igual que en la población: es un alta sin terminar. Si el cliente vuelve a intentar y se cobra, se cuenta una vez.

Un mes tiene cifras sólo si la fuente lo cubre entero: empieza después del primer hecho en vivo, dentro de los 400 días que se guardan, sin hechos pendientes de traducir, fallados ni en cuarentena. Si no, "Sin datos" y el motivo.

```sql
SELECT e.data->>'from' AS de, e.data->>'to' AS a, count(*)
FROM integration_event e
JOIN subscription s ON s.id = (e.data->>'subscriptionId')::uuid
JOIN users u ON u.id = s.user_id AND u.is_internal_account = false
LEFT JOIN subscription n ON n.id = s.succeeded_by_id
WHERE e.type = 'subscription.status_changed' AND e.historical = false
  AND e.occurred_at >= :desde AND e.occurred_at < :hasta
  AND NOT (e.data->>'to' = 'CANCELLED' AND (s.succeeds_id IS NOT NULL
       OR coalesce(n.status NOT IN ('PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED'), false)))
  AND NOT (e.data->>'from' = 'PENDING_AUTHORIZATION' AND (s.succeeds_id IS NOT NULL
       OR s.status IN ('PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED')
       OR EXISTS (SELECT 1 FROM subscription p WHERE p.succeeded_by_id = s.id
            AND p.status NOT IN ('PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED'))))
GROUP BY 1, 2;

SELECT e.data->>'direction' AS sentido, count(*) FROM integration_event e
JOIN subscription s ON s.id = (e.data->>'toSubscriptionId')::uuid
JOIN users u ON u.id = s.user_id AND u.is_internal_account = false
WHERE e.type = 'subscription.plan_changed' AND e.historical = false
  AND e.occurred_at >= :desde AND e.occurred_at < :hasta
  AND s.status NOT IN ('PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED')
  AND (e.data->>'fromSubscriptionId' = e.data->>'toSubscriptionId' OR s.succeeds_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM subscription p WHERE p.succeeded_by_id = s.id
            AND p.status NOT IN ('PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED')))
GROUP BY 1;

-- cobertura: tiene que dar 0
SELECT count(*) FROM integration_fact
WHERE table_name = 'subscription' AND captured_at < :hasta;
```

Cobertura y conteos se leen en la misma foto (`repeatable read`): el traductor borra el hecho y escribe el evento en una transacción. En el mes en curso, `:hasta` es ahora, y un hecho sin traducir alcanza para no dar cifras hasta que pase el relevo. El trigger filtra internas al capturar; una cuenta que pasó a interna después se saca con el valor de hoy.

Los hechos importados (`historical = true`) no se usan: llevan la fecha de la importación. La sucesión se reconoce por la fila actual, así no importa en qué mes cierra.

### M9. Impagos

**En palabras**: en gracia, suspendidas y activas con el cobro atrasado. "Desde" es cuándo se leyó el primer rechazo o, en una activa, cuándo debía cobrarse. El monto es el de un período, no una deuda acumulada.

```sql
SELECT b.id, b.user_id, b.status, b.next_charge_at, b.grace_started_at, b.grace_ends_at
FROM base b
WHERE b.status IN ('GRACE_PERIOD','SUSPENDED')
   OR (b.status = 'ACTIVE' AND b.next_charge_at < :ahora);
-- state = overdue: status IN ('ACTIVE','GRACE_PERIOD') AND next_charge_at < :ahora
```

### T4. Convivencia con los acuerdos (HOS-3258, HOS-2211)

Leído en la rama de esa épica, sin tocarla. Va a traer un pagador de clase `ACUERDO` con vertical nula y suscripciones hijas con método `AGREEMENT` sin opción de cobro; la plata vive sólo en el pagador. Por eso:

- los precios van por lista blanca (T1), y lo desconocido se informa;
- nunca `payment_method <> 'AGREEMENT'`: descartaría las filas con valor nulo;
- `vertical` es anulable en todas las respuestas;
- los clientes se cuentan por `user_id` distinto;
- la lista de suscripciones de soporte, que su AC-10.1 extiende, no se toca;
- F7.39a a F7.39d suman cada parte cuando esa clase esté en `staging`.

El único archivo compartido es el del detalle (`subscription-admin.schema.ts` y su servicio): quien mergee segundo conserva los dos lados.

### V2. Hojas de la segunda etapa

F7.21c y F7.32a a F7.39d. Las que dicen "necesita spec corta" la escriben antes de empezar. La foto diaria (F7.35a y F7.35b) conviene primera: cada día sin foto es un punto que no se recupera.

## Datos y migraciones

**MVP: ninguna migración**, ni de estructura ni de datos, ni permisos nuevos.

- No se agregan índices. `payment.fact_at`, `refund.executed_at` y `manual_payment` no los tienen, y con el volumen actual un recorrido completo alcanza. Si `EXPLAIN` en staging muestra más de 200 ms, se agrega en un cambio aparte.
- V2: F7.35a crea una tabla (estructural).

## Pruebas

- Pura: MRR, proyección, estados de cobro, borde de mes, CSV.
- Integración con base real: cada servicio, en `packages/service-core/test/integration/services/billing-insights-*.test.ts`, reusando los juegos de datos de `support/`.
- Rutas: `apps/api/test/integration/billing-insights/`, con una prueba parametrizada que todas comparten: 401, 403, 400, 200 y auditoría.
- Pantallas: los cuatro estados, la dirección de ida y vuelta y la ausencia de ceros inventados.
- Cruce final: F7.31.
- Smoke en staging sólo para F7.28b, F7.29, F7.30 (mueven estado de cobro) y F7.31.

Las suites de integración de service-core corren con `pnpm test:integration`, que crea la base; sin base fallan (`requireServiceTestDb`, `packages/service-core/test/integration/services/helpers.ts:60-68`). Los casos nuevos no agregan saltos condicionales.

## Riesgos

| Riesgo | Qué se hace |
|---|---|
| El monto por lote se separa del de conciliación | Prueba de paridad en F7.1 |
| Dos pantallas dan números distintos | Un solo lector de precio, población y mes; F7.31 los cruza |
| Alguien busca una cuenta interna y no la encuentra | El vacío ofrece incluirlas |
| Suscriptores se resuelve en memoria | Alcanza para miles; avisa en el log a las 5.000 filas |
| Movimiento sin historia al principio | "Sin datos", con el motivo |
| Pagos viejos sin fecha confiable | Se informan aparte; si son muchos, se ve en el smoke de F7.31 |
| Conflicto con HOS-2211 en el detalle | T4 |
| Las pantallas esperan a F5 y F6 | Servicios y endpoints no dependen de ellas y se mergean antes |
| Un ADMIN ve los botones de pago y no puede usarlos | No se dibujan sin el permiso (AC-F7a-9.5) |

## Issues existentes que absorbe

| Origen | Destino |
|---|---|
| HUE-07 (no hay ingresos, cobros ni MRR): se reproduce | F7.1 a F7.24 |
| PAG-18 (cobros sólo por suscripción): se reproduce | F7.14b, F7.15, F7.16 |
| API-17 (declarar impaga y transferencia suelta sin pantalla): se reproduce, y es más ancho: registrar una cuota abierta sólo existe para Partner | F7.28a, F7.28b, F7.28c, F7.29, F7.30 |
| Página Negocio (`/analytics/business`) PARCIAL (cinco conteos, sin permiso): se reproduce | F7.22 |
| HUE-16, recibos | F7.32a a F7.32c (V2, por decisión del dueño) |
| HUE-16, canjes, complementos activos, corridas de conciliación | F7.36a a F7.38b (V2) |
| HUE-10, avisos de MercadoPago en la ficha | F7.38a, F7.38b (V2). El indicador general es de F7b |
| HUE-06, plata en la ficha del cliente | Fuera: la ficha es de F2. Acá queda el destino, `/clientes/suscriptores?q=<id del usuario>` |

Ningún hallazgo asignado dejó de reproducirse.

**Linear**. HOS-2354 (MRR exacto) queda cubierta por F7.4, F7.20 y F7.22, salvo la rama de acuerdos: se cierra con F7.39c, no antes. HOS-2153 (E2E de pantallas de billing) se cubre en parte. HOS-3251 (cuotas del 1 al 10) no se toca: ninguna pantalla escribe un día fijo. HOS-46 quedó vieja: describe el billing anterior.

## Decisiones tomadas por default

1. El MRR incluye a los que están en gracia y excluye las bajas programadas (se muestran aparte).
2. El MRR va con descuentos, incluidos los temporales, y aparte se dice cuánto sube cuando terminen.
3. Las cuentas internas no cuentan en ningún número y aparecen en las listas sólo si se pide, también al buscar.
4. Un suscriptor es un cliente por vertical; "Clientes que pagan" cuenta personas.
5. Una prueba se considera convertida sólo si hay un pago acreditado, aunque llegue meses después.
6. Un ingreso es del mes en que se acreditó, y una devolución, del mes en que se ejecutó.
7. Un contracargo resta sólo cuando se perdió; mientras está abierto se muestra "en disputa".
8. No hay "esperado" de meses pasados: no quedó guardado y calcularlo hoy sería inventarlo.
9. El movimiento del mes dice cantidades; los montos quedan para V2.
10. Se reusa `BILLING_SUBSCRIPTION_INSPECT`: un ADMIN ve toda la plata.
11. La página Negocio se reemplaza y sus cinco conteos de fichas se pierden: no se mudan.
12. Las acciones manuales viven en la ficha, no en las listas.
13. Una transferencia suelta no es ingreso ni conversión: queda "En revisión, sin monto".
14. Suscriptores (clientes) y Suscripciones (soporte) son dos páginas.
15. La proyección muestra la fecha que calcula el sistema, que opera en UTC.

## Decisiones pendientes del dueño

Ninguna frena esta fase.

## Mapa AC a hoja

Cuando un AC tiene varias hojas, la de servicio o API garantiza el dato y la de pantalla cómo se ve. La última hoja que lo toca lo cierra.

| AC | Hojas |
|---|---|
| AC-F7a-1.1 | F7.1 |
| AC-F7a-1.2 | F7.1, F7.6, F7.8 |
| AC-F7a-1.3 | F7.1 |
| AC-F7a-1.4 | F7.2, F7.3b, F7.31 |
| AC-F7a-1.5 | F7.2, F7.3b, F7.4, F7.5, F7.8, F7.11a, F7.14b, F7.17, F7.18a, F7.21a, F7.25a, F7.31 |
| AC-F7a-1.6 | F7.2, F7.12, F7.31 |
| AC-F7a-1.7 | F7.3a, F7.16, F7.27b |
| AC-F7a-1.10 | F7.3a, F7.14b, F7.27b |
| AC-F7a-1.8 | F7.3b, F7.11a, F7.23a, F7.31 |
| AC-F7a-1.9 | F7.3a, F7.3b, F7.11a, F7.23a, F7.31 |
| AC-F7a-2.1 | F7.5, F7.7 |
| AC-F7a-2.2 | F7.5, F7.9, F7.31 |
| AC-F7a-2.3 | F7.5, F7.17 |
| AC-F7a-2.4 | F7.6, F7.9, F7.31 |
| AC-F7a-2.5 | F7.9, F7.22, F7.23a, F7.23b |
| AC-F7a-3.1 | F7.6, F7.8 |
| AC-F7a-3.2 | F7.5, F7.6, F7.8, F7.10a, F7.10b |
| AC-F7a-3.3 | F7.6, F7.7 |
| AC-F7a-3.4 | F7.6 |
| AC-F7a-3.5 | F7.8 |
| AC-F7a-3.6 | F7.8, F7.16, F7.19, F7.27a |
| AC-F7a-3.7 | F7.10a, F7.10b |
| AC-F7a-4.1 | F7.11a, F7.11b, F7.23a |
| AC-F7a-4.2 | F7.11a |
| AC-F7a-4.3 | F7.11a |
| AC-F7a-4.4 | F7.11a, F7.11b, F7.23a |
| AC-F7a-4.5 | F7.12, F7.13b, F7.23a |
| AC-F7a-4.6 | F7.12, F7.31 |
| AC-F7a-4.7 | F7.13a, F7.13b, F7.23b |
| AC-F7a-4.8 | F7.13a |
| AC-F7a-4.9 | F7.23a |
| AC-F7a-5.1 | F7.14b, F7.15, F7.16 |
| AC-F7a-5.2 | F7.14b, F7.16 |
| AC-F7a-5.3 | F7.14b, F7.16 |
| AC-F7a-5.4 | F7.16 |
| AC-F7a-5.5 | F7.7, F7.11b, F7.13b, F7.15, F7.18b, F7.20, F7.21b, F7.25b, F7.26 |
| AC-F7a-5.6 | F7.14b, F7.16 |
| AC-F7a-5.7 | F7.7, F7.10a, F7.11b, F7.13b, F7.15, F7.18b, F7.20, F7.21b, F7.25b, F7.26 |
| AC-F7a-6.1 | F7.17, F7.18b, F7.19 |
| AC-F7a-6.2 | F7.17, F7.18a |
| AC-F7a-6.3 | F7.18a, F7.18b, F7.19 |
| AC-F7a-6.4 | F7.18a |
| AC-F7a-6.5 | F7.19 |
| AC-F7a-7.1 | F7.4, F7.22 |
| AC-F7a-7.2 | F7.4 |
| AC-F7a-7.3 | F7.4 |
| AC-F7a-7.4 | F7.4, F7.31 |
| AC-F7a-7.5 | F7.4, F7.22 |
| AC-F7a-7.6 | F7.4 |
| AC-F7a-7.7 | F7.20, F7.22 |
| AC-F7a-7.8 | F7.22 |
| AC-F7a-7.9 | F7.21a, F7.21b, F7.24 |
| AC-F7a-7.10 | F7.21a |
| AC-F7a-7.11 | F7.21a, F7.21b, F7.24 |
| AC-F7a-7.12 | F7.21c |
| AC-F7a-8.1 | F7.25a, F7.25b, F7.27a, F7.31 |
| AC-F7a-8.2 | F7.14a, F7.14b, F7.27b |
| AC-F7a-8.3 | F7.27a, F7.27b |
| AC-F7a-8.4 | F7.27b |
| AC-F7a-9.1 | F7.28b |
| AC-F7a-9.2 | F7.29 |
| AC-F7a-9.3 | F7.30 |
| AC-F7a-9.4 | F7.28a, F7.28b, F7.29, F7.30 |
| AC-F7a-9.5 | F7.28b, F7.29, F7.30 |
| AC-F7a-9.6 | F7.28b, F7.29, F7.30 |
| AC-F7a-9.7 | F7.28b, F7.28c, F7.29, F7.30 |
| AC-F7a-10.1 | F7.32a, F7.32c |
| AC-F7a-10.2 | F7.32b, F7.32c |
| AC-F7a-11.1 | F7.33a, F7.33b |
| AC-F7a-11.2 | F7.34a, F7.34b |
| AC-F7a-11.3 | F7.34c, F7.35a, F7.35b |
| AC-F7a-12.1 | F7.36a, F7.36b |
| AC-F7a-12.2 | F7.37a, F7.37b |
| AC-F7a-12.3 | F7.38a, F7.38b |
| AC-F7a-13.1 | F7.39a, F7.39b, F7.39c |
| AC-F7a-13.2 | F7.39d |

| Hoja | Etapa | Complejidad | Depende de | Título |
|---|---|---|---|---|
| F7.1 | mvp | 3 | nada | El monto que paga cada suscripción se calcula en un solo lugar y por lote |
| F7.2 | mvp | 2 | F7.1 | Los totales miran la misma población: sin cuentas internas ni sucesiones dobles |
| F7.3a | mvp | 2 | nada | Cada cuota manual tiene un monto, aunque la tabla no lo guarde |
| F7.3b | mvp | 3 | F7.2, F7.3a | Todos los pagos se leen con la misma regla: cuándo entró, de quién es y si está en revisión |
| F7.4 | mvp | 2 | F7.2 | El MRR se calcula con una regla escrita y exacta |
| F7.5 | mvp | 3 | F7.2 | Una sola definición de en qué situación está cada suscriptor |
| F7.6 | mvp | 3 | F7.5, F7.3b | La lista de suscriptores filtra, ordena y suma con los mismos valores que muestra |
| F7.7 | mvp | 2 | F7.6, F7.26 | La API ofrece los suscriptores y el conteo por situación |
| F7.8 | mvp | 3 | F7.7, F6.9a, F6.9b, F5.44, F6.2d | Suscriptores: quién paga, cuánto, cuándo fue el último cobro y cuándo es el próximo |
| F7.9 | mvp | 2 | F7.8 | Suscriptores: arriba de la lista, cuántos hay en cada situación |
| F7.10a | mvp | 3 | F7.6, F7.26 | La API de la ficha dice el descuento vigente, el próximo monto y el último cobro |
| F7.10b | mvp | 2 | F7.10a, F6.9b, F5.4 | La ficha de la suscripción muestra el descuento, el próximo monto y el último cobro |
| F7.11a | mvp | 2 | F7.3b | Cuánto entró en un mes, con devoluciones y contracargos aparte |
| F7.11b | mvp | 2 | F7.11a, F7.26 | La API ofrece lo cobrado de un mes |
| F7.12 | mvp | 2 | F7.11a, F7.5 | Cuánto falta cobrar este mes y qué está atrasado |
| F7.13a | mvp | 2 | F7.5 | Proyectar los cobros de los próximos seis meses |
| F7.13b | mvp | 2 | F7.11b, F7.12, F7.13a | La API ofrece lo esperado del mes y la proyección |
| F7.14a | mvp | 1 | nada | El vencimiento de una cuota manual se calcula en un solo lugar |
| F7.14b | mvp | 3 | F7.3b, F7.14a | Todos los cobros, de tarjeta y manuales, se leen en una sola lista |
| F7.15 | mvp | 2 | F7.14b, F7.26 | La API ofrece la lista de cobros con filtros |
| F7.16 | mvp | 3 | F7.15, F6.9a, F6.9b, F6.9c, F5.44, F6.2d | Pantalla Cobros: pagados, pendientes, rechazados y devueltos en un lugar |
| F7.17 | mvp | 2 | F7.2 | Qué pruebas hay y cuáles vencen esta semana |
| F7.18a | mvp | 2 | F7.2 | Cuántas pruebas terminaron en un pago, mes a mes |
| F7.18b | mvp | 2 | F7.17, F7.18a, F7.26 | La API ofrece las pruebas y su conversión |
| F7.19 | mvp | 3 | F7.18b, F6.9a, F5.44, F6.2d | Pantalla Pruebas: quién vence esta semana y qué conversión tenemos |
| F7.20 | mvp | 2 | F7.4, F7.26 | La API entrega el MRR con su desglose |
| F7.21a | mvp | 3 | F7.2 | Contar qué cambió en el mes: altas, bajas y cambios de plan |
| F7.21b | mvp | 2 | F7.21a, F7.26 | La API ofrece el movimiento del mes |
| F7.21c | v2 | 3 | F7.24 | El movimiento del mes también dice cuánta plata entró y salió |
| F7.22 | mvp | 3 | F7.20, F6.10c, F5.44 | Resumen del negocio: el MRR reemplaza a los cinco conteos de la página Negocio |
| F7.23a | mvp | 3 | F7.13b, F7.22, F7.27a | Resumen del negocio: cuánto entró en el mes y cuánto falta |
| F7.23b | mvp | 1 | F7.23a | Resumen del negocio: qué cobros vienen en los próximos seis meses |
| F7.24 | mvp | 2 | F7.21b, F7.23b | Resumen del negocio: qué cambió en el mes |
| F7.25a | mvp | 2 | F7.12 | Quién debe: en gracia, suspendidas y con el cobro atrasado |
| F7.25b | mvp | 2 | F7.25a, F7.26 | La API ofrece la lista de impagos |
| F7.26 | mvp | 2 | nada | La base de los endpoints del negocio: un parámetro mal escrito se rechaza |
| F7.27a | mvp | 2 | F7.25b, F6.9b, F5.44, F6.2d | Pantalla de impagos |
| F7.27b | mvp | 2 | F7.27a, F7.16, F7.28b | Las cuotas manuales abiertas, en la misma pantalla |
| F7.28a | mvp | 1 | nada | El panel puede nombrar cada motivo de rechazo de un pago manual |
| F7.28b | mvp | 3 | F7.28a, F7.28c, F6.9b, F5.4 | Registrar el pago de una cuota manual desde la ficha de la suscripción |
| F7.28c | mvp | 2 | F7.56 | Los pagos manuales quedan en la auditoría con su acción y sin datos de más |
| F7.29 | mvp | 2 | F7.28b | Declarar impaga una cuota manual desde el panel |
| F7.30 | mvp | 2 | F7.29, F6.9c | Anotar una transferencia que no corresponde a ninguna cuota |
| F7.31 | mvp | 2 | F7.9, F7.10b, F7.19, F7.24, F7.27b, F7.30 | Cierre: los números de las pantallas coinciden entre sí sobre los mismos datos |
| F7.32a | v2 | 2 | F7.26 | La API lista los recibos de una suscripción |
| F7.32b | v2 | 2 | F7.32a | Un operador puede abrir el PDF de un recibo |
| F7.32c | v2 | 2 | F7.32b, F7.10b | Los recibos se ven en la ficha de la suscripción |
| F7.33a | v2 | 3 | F7.9 | Bajar los suscriptores a una planilla |
| F7.33b | v2 | 2 | F7.33a, F7.16 | Bajar los cobros a una planilla |
| F7.34a | v2 | 3 | F7.3b, F7.26 | Cuántos de cada tanda de altas siguen pagando |
| F7.34b | v2 | 2 | F7.34a, F5.44, F6.2d | Pantalla de cohortes |
| F7.34c | v2 | 3 | F7.35b, F7.24 | La evolución del MRR se ve en el resumen |
| F7.35a | v2 | 1 | F7.4 | La base puede guardar una foto diaria del MRR |
| F7.35b | v2 | 2 | F7.35a | Cada noche se guarda la foto del MRR |
| F7.36a | v2 | 2 | F7.26 | La API dice quién canjeó cada código de promo |
| F7.36b | v2 | 2 | F7.36a, F6.9e | Los canjes se ven en Códigos de promo |
| F7.37a | v2 | 2 | F7.26 | La API lista los complementos activos |
| F7.37b | v2 | 2 | F7.37a, F5.44, F6.2d | Pantalla de complementos activos |
| F7.38a | v2 | 3 | F7.26 | La API dice qué avisos de MercadoPago llegaron de una suscripción |
| F7.38b | v2 | 2 | F7.38a, F7.10b | Los avisos de MercadoPago se ven en la ficha de la suscripción |
| F7.39a | v2 | 3 | F7.31 | Los suscriptores por acuerdo se reconocen y su precio es el del acuerdo |
| F7.39b | v2 | 2 | F7.39a | Lo cobrado y lo esperado incluyen los acuerdos, una sola vez |
| F7.39c | v2 | 2 | F7.39a | El MRR muestra los acuerdos aparte |
| F7.39d | v2 | 2 | F7.39a | Una prueba que pasa a un acuerdo cuenta como convertida cuando se paga |
