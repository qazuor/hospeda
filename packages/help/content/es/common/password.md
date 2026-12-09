---
id: password
title: "Cambiar o agregar tu contraseña"
summary: "Cómo cambiar tu contraseña desde tu cuenta, cómo agregar una si entraste con Google o Facebook, y qué hacer si te la olvidaste."
audiences:
  - host
  - venue
  - experience
  - provider
  - partner
verticals: []
keywords:
  - "contrasena"
  - "cambiar contrasena"
  - "cambiar mi contrasena"
  - "cambio mi contrasena"
  - "agregar contrasena"
  - "nueva contrasena"
  - "olvide mi contrasena"
  - "recuperar contrasena"
  - "clave"
  - "cambiar mi clave"
  - "cambio mi clave"
  - "olvide mi clave"
  - "password"
destinations:
  - kind: page
    page: accountChangePassword
    label: "Cambiar contraseña"
  - kind: page
    page: accountAddPassword
    label: "Agregar contraseña"
  - kind: page
    page: accountEditProfile
    label: "Editar perfil"
public: false
related:
  - edit-profile
  - help-center
  - ai-assistants
covers:
  - "file:apps/web/src/components/account/ProfileEditSecuritySection.tsx"
  - "file:apps/web/src/components/auth/ChangePasswordForm.client.tsx"
  - "file:apps/web/src/components/account/SetPassword.client.tsx"
entryFor: []
reviewedAt: "2026-12-09"
---

## Qué podés hacer

Cambiar la contraseña con la que entrás a Hospeda desde {{link:page:accountChangePassword|Cambiar contraseña}}.

Si te registraste con Google o Facebook, podés {{link:page:accountAddPassword|agregar una contraseña}} para entrar también con tu correo.

## Cómo se hace

1. Entrá a {{link:page:accountEditProfile|Editar perfil}} y bajá hasta la sección «Seguridad».
2. Tocá «Cambiar contraseña». Si tu cuenta no tiene contraseña, el enlace dice «Agregar contraseña».
3. Para cambiarla, escribí tu «Contraseña actual», después la «Nueva contraseña» y repetila en «Confirmá la nueva contraseña».
4. Para agregarla, escribí la «Contraseña» y repetila en «Confirmá la contraseña».
5. Tocá «Cambiar contraseña» o «Establecer contraseña», según el caso.

## Qué esperar

- La contraseña nueva tiene que tener 8 caracteres o más, con una mayúscula, una minúscula, un número y un carácter especial.
- Al cambiarla ves «Tu contraseña fue actualizada correctamente.» y seguís con la sesión abierta.
- Si entraste con Google o Facebook, después de completar tu perfil el sitio te ofrece agregar una contraseña. Podés tocar «Saltar por ahora» y agregarla más tarde desde tu perfil.
- Algunas cuentas de comercio se crean con una contraseña provisoria. En ese caso el sitio te pide cambiarla antes de seguir.

## Qué NO esperar

- Recuperar la contraseña desde tu cuenta sin haber entrado: si te la olvidaste, se hace desde la pantalla de ingreso.
- Que cambiar la contraseña desconecte tus asistentes de IA: se desconectan aparte, como explica {{article:ai-assistants|la guía de los asistentes de IA}}.

## Problemas comunes

### Me olvidé la contraseña {#olvide}

En la pantalla de ingreso tocá «¿Olvidaste tu contraseña?», escribí tu correo y tocá «Enviar enlace de recuperación». Te llega un correo con un enlace para elegir una nueva. Si tenés asistentes de IA conectados, revisá en {{link:aiAssistants|Asistentes de IA}} si querés desconectarlos.

### Dice que la contraseña actual es incorrecta {#actual-incorrecta}

Revisá que estés escribiendo la contraseña con la que entraste. Si no la recordás, salí de tu cuenta y usá «¿Olvidaste tu contraseña?».

### No veo «Cambiar contraseña» {#no-veo}

Si entraste siempre con Google o Facebook, tu cuenta no tiene contraseña: el enlace dice «Agregar contraseña».
