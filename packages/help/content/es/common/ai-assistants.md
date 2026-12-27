---
id: ai-assistants
title: "Conectar o desconectar un asistente de IA"
summary: "Cómo conectar Claude, ChatGPT, Gemini u otro asistente compatible con MCP, cómo vincular el asistente por WhatsApp, y cómo desconectarlos."
audiences:
  - host
  - venue
  - experience
  - provider
  - partner
verticals: []
keywords:
  - "asistente"
  - "asistentes"
  - "asistente de ia"
  - "conectar asistente"
  - "desconectar asistente"
  - "claude"
  - "chatgpt"
  - "gemini"
  - "mcp"
  - "whatsapp"
  - "asistente por whatsapp"
  - "vincular whatsapp"
  - "desvincular whatsapp"
  - "código de vinculación"
  - "conector"
  - "inteligencia artificial"
destinations:
  - kind: aiAssistants
    label: "Asistentes de IA"
public: true
related:
  - reviews
  - inquiries
  - amenities
  - help-center
covers:
  - "entitlement:ai_assistant_access"
  - "entitlement:whatsapp_assistant_access"
  - "limit:max_whatsapp_interactions_per_month"
  - "limit:max_whatsapp_interactions_per_trial"
  - "file:apps/web/src/components/account/AiAssistantsPanel.client.tsx"
  - "file:apps/web/src/components/account/WhatsAppAssistantSection.client.tsx"
entryFor:
  - "page:mi-cuenta/asistentes-ia"
reviewedAt: "2026-12-26"
---

## Qué podés hacer

Conectar un asistente de IA a tu cuenta y desconectarlo cuando quieras, desde {{link:aiAssistants|Asistentes de IA}}.

Con un asistente conectado podés, por ejemplo, {{article:reviews|leer tus reseñas}} o {{article:inquiries|responder consultas}}.

También podés vincular tu WhatsApp para usar el asistente de Hospeda desde el chat, en la sección «Asistente por WhatsApp» de la misma pantalla. Consulta tus publicaciones, reseñas y consultas, y hace cambios en tus publicaciones después de que los confirmás.

## Cómo se hace

1. Entrá a «Asistentes de IA» en tu cuenta.
2. En «Cómo conectar un asistente», copiá la dirección del servidor MCP.
3. En Claude, ChatGPT, Gemini u otro asistente compatible con MCP, agregá un conector personalizado y pegá esa dirección.
4. Iniciá sesión en Hospeda y aprobá el acceso. La pantalla te muestra qué puede hacer el asistente.
5. Para desconectar uno, buscalo en «Asistentes conectados», tocá «Desconectar» y confirmá: pierde el acceso de inmediato y podés volver a conectarlo cuando quieras.
6. Cambiar o recuperar la contraseña no desconecta los asistentes: si querés que dejen de tener acceso, desconectalos acá.
7. Si ves el aviso de que la conexión de nuevos asistentes está pausada, por ahora no se pueden conectar más, pero sí desconectar los que ya tenés.
8. Para vincular tu WhatsApp, en «Asistente por WhatsApp» tocá «Vincular WhatsApp». Te mostramos un código con el formato `HOS-XXXX-XXXX` que vale 15 minutos y sirve una sola vez.
9. Tocá «Abrir WhatsApp con el código»: se abre una conversación con el número de Hospeda y el código ya escrito. Mandalo desde el número que querés vincular. Si preferís, debajo del botón tenés el código y el número del asistente, cada uno con su botón «Copiar», para mandarlo a mano. La pantalla dice «Esperando tu mensaje...» y avisa cuando quedó vinculado. Ahí también ves el número del asistente, para copiarlo.
10. Para desvincularlo, tocá «Desvincular» en la misma sección y confirmá: el asistente deja de responderte desde ese número de inmediato y podés volver a vincularlo cuando quieras.

## Qué esperar

- Al desconectarlo pierde el acceso de inmediato, y podés volver a conectarlo.
- El asistente viene incluido en tu plan, sin costo extra y sin límite de uso. Si tu cuenta tiene solo el plan gratuito, el asistente te avisa y te muestra los planes, y en Mi cuenta → Asistentes de IA vas a ver el mismo aviso.
- Antes de hacer cualquier cambio, el asistente por WhatsApp te muestra una vista previa con los botones «Enviar» y «Cancelar». No pasa nada hasta que tocás «Enviar»; con «Cancelar» no se hace el cambio, y si tardás demasiado la acción vence y tenés que pedirla de nuevo.
- El asistente por WhatsApp viene en los planes que lo incluyen o se suma con un complemento, y tiene un límite mensual de interacciones. Una interacción es una respuesta completa del asistente: tocar «Enviar» o «Cancelar» no cuenta. En «Asistentes de IA» ves cuántas usaste, te avisamos cuando te acercás al tope y, si llegás, el asistente te lo dice una vez y retoma el mes siguiente. Si no lo tenés, «Ver el complemento» te lleva a sumarlo; si ya lo tenés, el aviso del tope te lleva al complemento que suma más.
- Durante la prueba gratis el asistente por WhatsApp tiene su propio límite de interacciones para toda la prueba: no se renueva al empezar el mes y, si la prueba se extiende, lo que ya usaste sigue contando. Si llegás al tope, el asistente te lo dice una vez y te muestra los planes. Si además tenés un plan pago en otra vertical, primero se usa lo de la prueba y después lo del plan; en «Asistentes de IA» ves cuántas te quedan de cada uno.

## Qué NO esperar

- Usarlo con una cuenta que no administra ningún negocio en Hospeda: los asistentes de IA son solo para cuentas con alojamientos, comercios, experiencias, publicaciones, ficha de aliado o ficha de proveedor.
- Conectar asistentes nuevos mientras la conexión está pausada; los que ya tenés se pueden desconectar igual.
- Que el asistente haga cambios sin pedirte confirmación en las acciones que la piden.
- Que el asistente por WhatsApp te responda desde un número que no vinculaste: un número sin vincular recibe solo un aviso para vincularlo.
- Que siga funcionando si cambiás de número sin volver a vincular: el número nuevo necesita su propio código.

## Problemas comunes

### Cambié la contraseña {#cambie-contrasena}

Tus asistentes siguen conectados. Si querés que dejen de tener acceso, desconectalos en «Asistentes conectados».

### Cambié de número de WhatsApp {#whatsapp-cambio-de-numero}

Desvinculá el número actual y vinculá el nuevo con un código nuevo en {{link:aiAssistants|Asistentes de IA}}. El número nuevo no funciona hasta que lo vinculás.

### El código de WhatsApp no funciona {#whatsapp-codigo}

Revisá que lo mandes desde el número que querés vincular, que no hayan pasado 15 minutos y que sea el último código que generaste. Para no equivocarte en ninguna letra, copialo con el botón «Copiar» que está al lado. Si sigue sin funcionar, generá uno nuevo en {{link:aiAssistants|Asistentes de IA}}.

### El asistente no encuentra la dirección {#direccion}

Copiá de nuevo la dirección del servidor MCP desde {{link:aiAssistants|Asistentes de IA}} y pegala completa.
