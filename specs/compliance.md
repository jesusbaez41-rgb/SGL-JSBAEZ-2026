# Matriz de cumplimiento — SGL

**Última revisión:** 2026-12-08  
**Alcance:** Samba AD, carpetas privadas, stack SGL web, PostgreSQL, autenticación web (HU-COM-14), CRUD de usuarios (HU-COM-02), autenticación de PC cliente/GPO (HU-COM-01), laboratorios/equipos y MeshCentral (HU-COM-03), registro y monitoreo de PCs con agente (HU-COM-04), administración de grupos y membresías (HU-COM-05), catálogo de aplicaciones e instaladores (HU-COM-07), filtrado de navegación por listas blancas (HU-COM-09), monitoreo en tiempo real y KVM (HU-COM-10), almacenamiento académico en carpetas personales Samba (HU-COM-11), specs.

## Resultado global

| Área | Resultado |
|---|---|
| Samba AD (DNS, Kerberos, SMB, dominio) | **Funciona** |
| Carpetas privadas por usuario | **Funciona** (aislamiento verificado, HU-COM-11) |
| Stack Docker (frontend/backend/db) | **Funciona** |
| Autenticación web contra Samba AD (LDAPS) | **Implementada** (HU-COM-14) |
| Sesión JWT revocable + inactividad | **Implementada** (HU-COM-14) |
| RBAC por permisos y redirección por rol | **Implementado** (HU-COM-14) |
| Auditoría de acceso append-only | **Implementada** (HU-COM-14, CA-12) |
| Auditoría de acciones administrativas | **Implementada** (HU-COM-12: consulta, filtros, inmutabilidad y rol de app) |
| CRUD de usuarios sincronizado con Samba AD | **Implementado** (HU-COM-02) |
| Autenticación de PC cliente Windows (Kerberos) | **Funciona** (dominio `clockwork.local`, `PartOfDomain=TRUE`, `nltest` y `klist` OK) |
| GPO y perfil por rol | **Implementado** (OUs `SGL`, grupos `SGL-*`, GPOs `SGL-Base` y por rol; `gpresult`/`gpo list` OK) |
| Registro de sesión de PC | **Implementado** (`sesion_activa` con usuario, equipo y hora; agente de logon `SGL-Navegacion-Sesion`) |
| Laboratorios y equipos (HU-COM-03) | **Implementado** (CA-06 verificado con `sgl-win`) |
| Registro y monitoreo de PCs con MeshCentral (HU-COM-04) | **Implementado** (MAC/hostname/IP, sync y estado en vivo) |
| Grupos y membresías con Samba AD (HU-COM-05) | **Implementado** (CRUD, estudiantes, docentes y auditoría) |
| Catálogo de aplicaciones e instaladores (HU-COM-07) | **Implementado** (SHA-256, metadatos y vínculos por laboratorio) |
| Despliegue remoto de aplicaciones (HU-COM-08) | **Parcial** (despliegue masivo vía MeshCentral en revisión; estado por equipo y reintentos implementados) |
| Permisos por grupo y políticas de ejecución (HU-COM-06) | **Implementado** (matriz app × grupo, AppLocker y despliegue a las PCs) |
| Filtrado de navegación por listas blancas (HU-COM-09) | **Implementado y verificado en PC** (listas por grupo, unión, proxy Squid, firewall local, dominios de soporte y despliegue) |
| MeshCentral + `/mesh` | **Funciona** (agente `sgl-win` conectado y sincronizado) |
| Esquema PostgreSQL | 23 tablas + triggers de inmutabilidad |
| Specs RN-001…RN-020 | **Presentes** |

## HU-COM-14 — estado de criterios de aceptación

| CA | Estado | Evidencia |
|---|---|---|
| CA-01 Formulario de login | ✅ | `frontend/src/views/auth/LoginView.vue` |
| CA-02 Validación contra Samba AD (LDAPS) | ✅ | `backend/src/modules/auth/ldap.service.js` |
| CA-03 JWT con uid/rol/permisos y expiración | ✅ | `auth.service.js`, `utils/jwt.js`, `JWT_EXPIRES` |
| CA-04 Roles web habilitados | ✅ | `config/permissions.js` (ESTUDIANTE rechazado) |
| CA-05 Redirección por rol | ✅ | `/academico`, `/tecnico`, `/docencia` |
| CA-06 Menú y vistas dinámicas | ✅ | `layouts/AdminLayout.vue` |
| CA-07 Matriz de permisos | ✅ | `config/permissions.js`, `specs/hu-14.md` §4 (Admin Técnico con `users:read`/`users:manage` por HU-COM-02) |
| CA-08 Denegación 403 + página | ✅ | `rbac.middleware.js`, `views/errors/AccessDeniedView.vue` |
| CA-09 Error genérico + bloqueo | ✅ | `AUTH_MAX_ATTEMPTS`, `AUTH_LOCK_MINUTES` |
| CA-10 Logout invalida token | ✅ | `sesion_web.revocada_en` |
| CA-11 Expiración por inactividad | ✅ | `SESSION_IDLE_MINUTES`, heartbeat, aviso UI |
| CA-12 Auditoría de acceso | ✅ | `evento_autenticacion` append-only |
| CA-13 Protección de rutas y APIs | ✅ | `auth.middleware.js`, guard Vue Router |
| CA-14 Inactivo / sin rol | ✅ | `auth.service.js`, `auth.middleware.js` |

### Verificación en vivo (2026-11-04, `192.168.100.58`)

Pruebas ejecutadas contra el stack desplegado (HTTPS):

| Prueba | Resultado |
|---|---|
| Login `aacademico` (ADMIN_ACADEMICO) | 200, 9 permisos, redirección a `/academico` |
| Login `atecnico` (ADMIN_TECNICO) | 200, resumen de laboratorios/equipos |
| Login `docente` (DOCENTE) | 200, resumen de sus grupos |
| Login `estudiante` (ESTUDIANTE) | 403 `ROL_NO_HABILITADO` |
| Contraseña inválida | 401 `CREDENCIALES_INVALIDAS` (mensaje genérico) |
| 5 intentos fallidos | Bloqueo 15 min; 6.º intento 401 `CUENTA_BLOQUEADA` |
| `/api/users` como docente | Solo el estudiante de `GRP-1A` |
| `/api/users` como admin académico | Los 4 usuarios |
| `/api/audit/events` como docente | 403 `ACCESO_DENEGADO` (auditado) |
| `/api/audit/events` como admin académico | 200 con eventos |
| `/api/monitoring/overview` como docente | 200, grupo `GRP-1A` |
| Logout y reuso del token | 401 `SESION_REVOCADA` |
| Inactividad forzada (`ultima_actividad` -2 h) | 401 `SESION_EXPIRADA`, motivo `INACTIVIDAD` |
| `UPDATE`/`DELETE` sobre `evento_autenticacion` | Rechazado por trigger `trg_evento_auth_inmutable` |
| `http://…:8080` con `FORCE_HTTPS=false` (local) | 200, SPA y API por HTTP |
| `http://…:8080` con `FORCE_HTTPS=true` (prod) | 308 → `https://…` (conserva POST) |
| `https://…` | 200 |

Los eventos quedan en `evento_autenticacion` con `LOGIN`, `LOGOUT`,
`LOGIN_FALLIDO`, `LOGIN_BLOQUEADO`, `ROL_NO_HABILITADO`, `ACCESO_DENEGADO` y
`SESION_EXPIRADA`.

## HU-COM-02 — estado de criterios de aceptación

| CA | Estado | Evidencia |
|---|---|---|
| CA-01 Sincronización con Samba AD | ✅ | `users.service.js` + `ldap.service.js` (LDAPS, con compensación) |
| CA-02 Asignación de roles | ✅ | `users.validators.js` (4 roles válidos) |
| CA-03 Unicidad de cuenta | ✅ | `assertNoDuplicates` + `uq_usuario_uid/email` |
| CA-04 Creación/Modificación/Desactivación | ✅ | `POST/PATCH /api/users`, LDAP `add`/`modify` |

**RBAC:** `users:read` y `users:manage` para Admin Académico y Admin Técnico;
el Docente conserva solo lectura limitada a sus grupos (RN-017).

**Auditoría (RN-010):** altas y modificaciones se insertan en `auditoria`
(acciones `CREAR`/`ACTUALIZAR`, entidad `usuario`) con actor, IP, fecha y
detalle. La contraseña nunca se almacena ni se audita.

**Desactivación:** actualiza `usuario.activo`, deshabilita la cuenta en Samba AD
(`userAccountControl = 514`) y revoca las sesiones web activas.

### Verificación en vivo HU-COM-02 (2026-11-04)

| Prueba | Resultado |
|---|---|
| Alta por LDAPS con contraseña | Cuenta creada en AD (`samba_sid`/`samba_dn`) y en PostgreSQL |
| Login con la cuenta creada | 200 |
| `uid` duplicado en BD | 409 `UID_DUPLICADO` |
| `uid` existente solo en AD | 409 `UID_DUPLICADO_AD` |
| `email` duplicado | 409 `EMAIL_DUPLICADO` |
| Rol inválido / contraseña débil | 400 con detalle |
| Edición de nombre/correo | Reflejada en AD y PostgreSQL |
| Cambio de contraseña | Nueva clave 200; clave anterior 401 (`old password allowed period = 0`) |
| Desactivación | AD `UAC=514`, `activo=false`, sesiones revocadas |
| Reactivación | Login correcto de nuevo |
| Docente intenta crear/editar | 403 `ACCESO_DENEGADO` |
| Admin Técnico crea/edita | Permitido |
| Registro en `auditoria` | `CREAR`/`ACTUALIZAR` por cada operación |

## HU-COM-01 — estado de criterios de aceptación

Leyenda: ✅ cumple · 🟡 parcial · ⏳ pendiente de implementación/verificación.

| CA | Requisito | Estado | Evidencia / brecha |
|---|---|---|---|
| CA-01 | Validación contra Samba AD (LDAP/Kerberos) | ✅ | `ldap.service.js` + `auth.service.js` (LDAPS); probado 2026-11-04. |
| CA-02 | Sesión/JWT con rol y permisos | ✅ | JWT con `uid`, `rol`, `permisos`, `jti`; `sesion_web` revocable. |
| CA-03 | Error sin información sensible | ✅ | Credenciales inválidas → 401 genérico; el 403 de rol solo se emite tras un bind LDAP correcto, así que no permite enumerar cuentas. |
| CA-04 | Kerberos/LDAP en PC cliente | ✅ | `sgl-win` unida a `clockwork.local` (`PartOfDomain=TRUE`), DNS `192.168.100.58` y `nltest /dsgetdc:clockwork.local` OK. |
| CA-05 | Perfil y GPO por rol | ✅ | OUs `SGL` (`Usuarios`, `Grupos`, `Equipos` por rol), grupos `SGL-*` y GPOs `SGL-Base`/por rol; `gpresult /r` aplica `SGL-Base` y `samba-tool gpo list` devuelve la GPO del rol. |
| CA-06 | Registro de sesión (usuario, PC, hora) | ✅ | `sesion_activa` con 7 sesiones reales de `sgl-win` (usuario, equipo, `hora_inicio`/`hora_fin`, IP) registradas por el agente `SGL-Navegacion-Sesion`. |
| CA-07 | Error genérico en PC | ✅ | `net use` con contraseña incorrecta de `CLOCKWORK\estudiante` y con un usuario inexistente devuelve el mismo `Error de sistema 1326`. |
| CA-08 | LDAPS backend–Samba AD | ✅ | `ldaps://dc.clockwork.local:636` + CA + `rejectUnauthorized=true`. |
| CA-09 | Tickets Kerberos en PC | ✅ | `klist` en `sgl-win` muestra el TGT de `SGL-WIN$` emitido por `CLOCKWORK.LOCAL`. |
| CA-10 | Respuesta API con rol | ✅ | `POST /api/auth/login` devuelve token, usuario, permisos y sesión. |
| CA-11 | Sin contraseñas en texto plano | ✅ | `usuario` no tiene columna de contraseña; bind LDAP en memoria; `.env` solo guarda credencial de servicio. |

**Resumen HU-COM-01:** 11 CA cumplidos · 0 parciales · 0 pendientes.

**Evidencia de la PC cliente:**

1. **Unión al dominio:** `sgl-win` tiene `PartOfDomain=TRUE`, DNS `192.168.100.58`, `nltest /dsgetdc:clockwork.local` resuelve el DC y `klist` muestra el TGT de la cuenta de equipo `SGL-WIN$`.
2. **Estructura AD:** `OU=SGL` con `Usuarios`, `Grupos`, `Equipos` y sub-OUs `AdminAcademico`, `AdminTecnico`, `Docentes` y `Estudiantes`; grupos `SGL-AdminAcademico`, `SGL-AdminTecnico`, `SGL-Docente` y `SGL-Estudiante` con sus miembros.
3. **GPO por rol:** `SGL-Base` vinculada a `OU=Equipos` y `SGL-AdminAcademico`/`SGL-AdminTecnico`/`SGL-Docente`/`SGL-Estudiante` a sus OUs; `gpresult /r` muestra `SGL-Base` aplicada y `reg query HKLM\SOFTWARE\SGL\Policy` devuelve `Base=SGL-Base` y `EnableFirstLogonAnimation=0`.
4. **Sesión de PC:** el agente `SGL-Navegacion-Sesion` registra el logon en `POST /api/navigation/session`; `sesion_activa` acumula 7 filas reales de `sgl-win` con usuario, equipo, hora e IP.
5. **Error genérico:** contraseña incorrecta y usuario inexistente devuelven el mismo `Error de sistema 1326`, sin distinguir si la cuenta existe.

El detalle y el plan están en `specs/hu-01.md`.

## HU-COM-03 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Registrar nombre, ubicación y subred | ✅ | `POST /api/labs`, tabla `laboratorio` |
| CA-02 | Validar subred IPv4/CIDR | ✅ | `labs.validators.js` + trigger `tg_laboratorio_subred_valida` |
| CA-03 | Listar laboratorios ordenados con detalle | ✅ | `GET /api/labs` (orden por nombre + conteo de equipos) |
| CA-04 | Equipo obligatoriamente asociado a un laboratorio | ✅ | `equipo.laboratorio_id NOT NULL` + FK `RESTRICT`; API valida |
| CA-05 | MAC y hostname únicos | ✅ | `uq_equipo_mac`, `uq_equipo_hostname`; normalización + 409 |
| CA-06 | Estado/IP/usuario desde MeshCentral | ✅ | Bridge `/devices` + sync verificado: `sgl-win` ENCENDIDO, `192.168.100.100`, usuario `CLOCKWORK\luan` |

**Resumen HU-COM-03:** 6 CA cumplidos · 0 pendientes.

**Verificación CA-06:**

1. MeshCentral activo y publicado en `/mesh/`.
2. Cuenta `sgladmin` y grupo `SGL-Lab` creados.
3. Agente instalado en el Win10 (`sgl-win`) y conectado.
4. `Equipos → Sincronizar estado` actualizó estado/IP/usuario correctamente.

> El backend debe usar `MESH_API_URL=http://172.18.0.1:4444`.
> `host.docker.internal` resuelve a `172.17.0.1`, donde el bridge no escucha,
> y produce `fetch failed`.

El instalador Windows para `SGL-Lab` quedó publicado en `/mesh/instalador`
(`meshagent64-SGL-Lab.exe`, 3.4 MB) y se sirve desde `frontend/static`.
El detalle está en `specs/hu-03.md` y la instalación en `docs/meshcentral.md`.

## HU-COM-04 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Instalación del agente y conexión WSS | ✅ | `docs/agent-windows.md`; `sgl-win` conectado a `SGL-Lab` |
| CA-02 | Registro de MAC, hostname e IP | ✅ | Bridge `ListDevices --details` (`net.netif2.mac`) + sync |
| CA-03 | Conexión saliente sin puertos entrantes | ✅ | MeshAgent inicia WSS hacia `/mesh/` |
| CA-04 | Listado de PCs por laboratorio | ✅ | `GET /api/equipment?laboratorio_id=` + filtro UI |
| CA-05 | Estado, IP y usuario activo desde MeshCentral | ✅ | `meshcentral.service.js` + bridge |
| CA-06 | Datos actualizados en el panel | ✅ | Sync bajo demanda + auto-refresco cada 30 s |
| CA-07 | Backend consume API de MeshCentral | ✅ | Bridge `172.18.0.1:4444` |
| CA-08 | Actualización periódica o bajo demanda | ✅ | `MESH_SYNC_MINUTES` + `GET /api/equipment` |
| CA-09 | Error controlado con estado Desconocido | ✅ | `mesh_error:true`, `estado=DESCONOCIDO`, log y auditoría |

**Resumen HU-COM-04:** 9 CA cumplidos · 0 pendientes.

**Registro automático:** el bridge obtiene MAC/hostname/IP de MeshCentral y el
backend hace upsert en `equipo`; si la PC no existe, infiere el laboratorio por
`laboratorio.subred` (RN-001). Si no hay MAC o laboratorio, no crea el registro
y lo reporta en el resumen.

**Errores:** si MeshCentral no responde, la API devuelve las filas con
`mesh_error: true` y `estado: "DESCONOCIDO"`; el detalle técnico queda solo en
el log.

El detalle está en `specs/hu-04.md`.

## HU-COM-05 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Código único en plataforma y Samba AD | ✅ | `groups.service.js`, `ldap.service.js`, `uq_grupo_codigo` |
| CA-02 | Sincronización de altas/modificaciones con Samba AD | ✅ | `groups.service.create/update` + `ldap.createGroup/updateGroup` |
| CA-03 | No se eliminan cuentas de estudiantes al borrar un grupo | ✅ | `groups.service.remove` + cascada solo en relaciones |
| CA-04 | Operaciones LDAP sobre grupos | ✅ | `ldap.service.js` (create/update/delete/members) |
| CA-05 | Persistencia de `samba_sid`/`samba_dn` | ✅ | Tabla `grupo` y servicio de grupos |
| CA-06 | Eliminación segura de relaciones | ✅ | `membresia_grupo`/`asignacion_docente` con `ON DELETE CASCADE` |
| CA-07 | Solo estudiantes como miembros | ✅ | Validación `rol = ESTUDIANTE` |
| CA-08 | Múltiple membresía | ✅ | `uq_membresia_usuario_grupo` + alta por grupo |
| CA-09 | Asignación de docentes para monitoreo | ✅ | `asignacion_docente` + `addTeacher` |
| CA-10 | Auditoría de acciones críticas | ✅ | `recordAuditEvent` en altas, cambios y membresías |

**Resumen HU-COM-05:** 10 CA cumplidos · 0 pendientes.

**Decisiones de diseño:**

- El código del grupo se normaliza a mayúsculas y es inmutable después de la
  creación para no romper el DN ni las membresías en Samba AD.
- Los estudiantes se agregan como miembros del grupo en Samba AD.
- Los docentes **no** se agregan como miembros del grupo en Samba AD; se
  asignan en `asignacion_docente` para habilitar el monitoreo (RN-015).
- El Docente solo puede listar/consultar los grupos que tiene asignados
  (RN-017).

El detalle está en `specs/hu-05.md`.

## HU-COM-07 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Verificación del checksum antes de guardar (RNF-006) | ✅ | `apps.checksum.js` + `apps.service.create/update` (SHA-256 por streaming) |
| CA-02 | Solo se despliega si la app está vinculada al laboratorio (RN-002) | ✅ | `apps.service.link` + `assertAppLinked` |
| CA-03 | Una sola versión activa por app y laboratorio (RN-007) | ✅ | `apps.service.link` + índice `ux_vinculo_app_lab_activo` |
| CA-04 | Registro de ruta, parámetros, versión y checksum | ✅ | Tabla `aplicacion`, `apps.validators.js` y `AppsView.vue` |
| CA-05 | Auditoría de acciones críticas (RN-010) | ✅ | `recordAuditEvent` en altas, cambios, bajas, vínculos y verificación |
| CA-06 | Subida del instalador con SHA-256 automático (RNF-006) | ✅ | `apps.upload.js` + `apps.storage.js` + `apps.service.createFromUpload` |

**Resumen HU-COM-07:** 6 CA cumplidos · 0 pendientes.

**Decisiones de diseño:**

- El checksum se normaliza a SHA-256 hexadecimal (64 caracteres) y se calcula
  leyendo el archivo por streaming.
- Si el instalador no existe, la ruta es remota o el hash no coincide, no se
  guarda la fila y se devuelve `400`.
- El vínculo app-laboratorio se crea sin permisos de grupo (RN-008); los
  permisos se habilitan en una HU posterior.
- Desvincular conserva el historial (`activo = false`), por lo que RN-007 solo
  limita las filas activas.
- Con vínculos activos no se permite cambiar nombre ni versión de la app.
- `assertAppLinked` queda disponible para HU-COM-08 como precondición de
  despliegue (RN-002).
- El instalador se puede subir desde el navegador (arrastrar `.msi`/`.exe`):
  el backend lo guarda en `APPS_INSTALLERS_DIR`, calcula el SHA-256 y da de
  alta la app en un paso. La columna `aplicacion.origen` distingue `upload`
  de `ruta` (migración `05-hu07-apps-upload.sql`).
- Extensiones permitidas: `.msi`, `.exe`, `.msix`, `.appx`, `.zip`. Tamaño
  máximo por archivo: `APPS_MAX_UPLOAD_MB` (1024 MB por defecto).
- Si el alta de una app subida falla, el archivo se borra del servidor; al
  eliminar la app, el instalador se borra solo si ninguna otra app lo usa.

El detalle está en `specs/hu-07.md`.

## HU-COM-08 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Despliegue masivo silencioso en menos de 2 s (RN-003, RNF-004) | 🟡 parcial | `deployments.service.create` despacha en paralelo y responde en ≈130 ms, pero el despliegue masivo sigue en revisión sobre el parque real de equipos. |
| CA-02 | Equipos apagados quedan PENDIENTE y se reintentan (RNF-005, RNF-006) | ✓ | `despacharEquipo` + barrido `deployments.sync` + `POST /:id/retry` |
| CA-03 | Monitoreo de estado por equipo (RF-017) | ✓ | `despliegue_equipo.estado` + `DeploymentDetailModal.vue` |
| CA-04 | Desinstalación remota | ✓ | Tipo `DESINSTALAR`; MSI con `msiexec /x`, EXE con el desinstalador del registro (cierra la app si está abierta y verifica que quedó desinstalada; si ya no está, se considera exitoso) |
| CA-05 | Validación del vínculo antes de desplegar | ✓ | `assertAppLinked` → `409 APP_NO_VINCULADA` |
| CA-06 | Envío de comandos a MeshCentral | ✓ | `deployments.mesh.desplegar` → bridge `POST /desplegar` |
| CA-07 | Actualización de estados según los reportes | ✓ | `despacharEquipo` + refresco automático cada 2 s que se reanuda al reintentar |
| CA-08 | Reintentos de equipos pendientes o fallidos | ✓ | `POST /api/deployments/:id/retry` y barrido `sweep` |
| CA-09 | Recepción vía agente con privilegios de sistema (RN-005) | ✓ | `meshctrl RunCommand --powershell` (agente como servicio `LocalSystem`) |
| CA-10 | Instalación silenciosa | ✓ | `apps.installer` detecta MSI/NSIS/Inno/InstallShield/WiX/AIMP; el bridge aplica el switch correcto, corta a los 10 min y crea accesos directos si el instalador no los creó |
| CA-11 | Reporte de estado desde la PC | ✓ | El agente devuelve `SGL_EXITCODE` y el bridge lo parsea |

**Resumen HU-COM-08:** 10 CA cumplidos · 1 parcial (CA-01, despliegue masivo
silencioso en revisión sobre el parque real).

**Decisiones de diseño:**

- El despliegue siempre nace de un vínculo app-laboratorio (`despliegue.vinculo_id`),
  así que RN-002 se cumple por esquema además de por la validación del servicio.
- La orden se envía sin esperar la respuesta del equipo: el alta responde en
  menos de 2 segundos (CA-01) y el resultado por equipo se refleja después.
- MeshCentral encola las órdenes de los equipos apagados pero no las ejecuta;
  por eso el backend las mantiene en PENDIENTE y las reintenta cuando el
  agente vuelve a estar en línea.
- La desinstalación usa `aplicacion.comando_desinstalacion`; para los `.msi`
  sin comando propio se usa `msiexec /x`.
- El bridge se despliega como servicio systemd (`sgl-mesh-bridge`) y expone
  `POST /desplegar` además de `GET /devices`.
- Si el instalador no crea accesos directos, el bridge los crea en el Menú
  Inicio y el escritorio público con `nombre_app`/`ruta_ejecutable` (CA-10).

El detalle está en `specs/hu-08.md`.
## HU-COM-06 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Restricción por defecto (RN-008) | ✓ | `permiso_app_grupo.habilitado DEFAULT FALSE`; ausencia = `false` en la matriz |
| CA-02 | Unión de permisos (RN-013) | ✓ | `policies.service.efectivos` (unión por laboratorio) |
| CA-03 | Bloqueo efectivo (RN-009) | ✓ verificado en PC | Windows 10 Pro no tiene AppLocker: ACL de NTFS `deny (X)` por SID de grupo sobre la carpeta de cada app no habilitada; verificado en `sgl-win` (WinRAR `CLOCKWORK\GRP-1A:(DENY)(S,X)`, 7-Zip sin deny) |
| CA-04 | Aplicación de políticas en la PC | ✓ verificado | Tarea `SGL-Apps` (SYSTEM, `AtStartup`) + ejecución inmediata al desplegar; log `apps.log` (`2 bloqueo(s), 0 fallo(s)`) |
| CA-05 | Bloqueo local y registro del intento | ✓ verificado | El bloqueo es local por ACL de NTFS y queda registrado en `apps.log` (`2 bloqueo(s), 0 fallo(s)`); sin AppLocker en Win10 Pro no hay Event Log, así que el registro es el log del agente. |
| CA-06 | Unión de permisos del estudiante | ✓ | `GET /api/policies/users/:id/effective` |
| CA-07 | Generación de políticas | ✓ | `policies.service.generar` + `construirScriptApps` (ACL) y XML AppLocker como registro |
| CA-08 | Despliegue vía MeshCentral | ✓ verificado en PC | `POST /api/policies/:id/deploy` → bridge `/apps` → `COMPLETADO` en `sgl-win` |
| CA-09 | Auditoría del despliegue | ✓ | Eventos `CAMBIO_PERMISO`, `EJECUTAR` y `DESPLEGAR` |

**Resumen HU-COM-06:** 9 CA cumplidos · 0 pendientes. El bloqueo efectivo y su
registro están verificados en `sgl-win` con ACL por SID (CA-03/CA-04/CA-05/CA-08).
Limitación conocida: Windows 10 Pro no incluye AppLocker, así que el intento
bloqueado queda en `apps.log` y no en el Event Log del sistema.

**Decisiones de diseño:**

- La regla AppLocker se genera por **grupo** (SID de Samba AD) y se combina en
  una política por laboratorio; así un estudiante solo recibe las apps de sus
  grupos (RN-004/RN-013).
- `politica_ejecucion` guarda el XML por grupo y `politica_laboratorio` el XML
  combinado que se despliega.
- `aplicacion.ruta_ejecutable` es la ruta del binario instalado en la PC; si
  falta, la app se excluye de la política y la interfaz lo avisa.
- El despliegue usa la misma infraestructura que HU-COM-08 (estado en vivo de
  MeshCentral, despacho por equipo y auditoría).
- La política incluye una regla `FilePublisherRule` para todo lo firmado por
  Microsoft, reglas explícitas para `System32`, `SystemApps` y
  `WindowsApps`, y una colección **Appx** para `WindowsApps`, `SystemApps` e
  `ImmersiveControlPanel`. Sin la colección Appx, AppLocker bloquea todas
  las apps empaquetadas (evento 8027) y el menú Inicio deja de responder
  (ver §15 de `specs/hu-06.md`).
- Verificado en `sgl-win`: `SrpV2\Exe` con `EnforcementMode=1`, la regla de
  7-Zip para el SID de `GRP-1A`, la tarea `SGL-Lockdown` creada con
  `C:\ProgramData\SGL\SGL-Lockdown.ps1` y cero eventos 8004 tras el
  redespliegue.

El detalle está en `specs/hu-06.md`.
## Leyenda RN

- **Cubierta**: la regla se garantiza con el esquema o el código actual.
- **Parcial**: existe la base (tabla, trigger, API o infraestructura) pero falta parte funcional.
- **Pendiente**: no implementada.

| Regla | Estado | Evidencia verificada | Falta |
|---|---|---|---|
| RN-001 | Cubierta (BD + API/UI + sync) | `equipo.laboratorio_id NOT NULL` + FK `RESTRICT`; `/api/equipment` valida el laboratorio; el sync lo infiere por subred y no crea PCs huérfanas | — |
| RN-002 | Cubierta (API + despliegue) | `apps.service.link` crea el vínculo app-laboratorio y `assertAppLinked` lo exige antes de desplegar (HU-COM-07); el despliegue de HU-COM-08 lo invoca y responde `409 APP_NO_VINCULADA` | — |
| RN-003 | Cubierta (API) | `deployments.service.create` genera un despliegue para todas las PCs del laboratorio y no permite seleccionar PCs individuales (HU-COM-08) | — |
| RN-004 | Cubierta (API + PC) | `policies.service.efectivos` calcula la unión de permisos de los grupos del estudiante; la regla AppLocker se limita al SID del grupo y al laboratorio del vínculo (HU-COM-06); el intento bloqueado queda en `apps.log` | — |
| RN-005 | Cubierta (infra + API) | El agente se instala como servicio Windows `LocalSystem` (`docs/agent-windows.md`); las órdenes viajan por `meshctrl RunCommand --powershell` (HU-COM-08) | — |
| RN-006 | Cubierta (BD + API) | `despliegue_equipo.estado/intentos/mensaje_error`; `equipo.estado/ultimo_reporte` (HU-COM-03/HU-COM-04); reintento individual (`POST /:id/retry` con `equipo_id`) y masivo, más barrido automático de los equipos que se encienden (HU-COM-08) | — |
| RN-007 | Cubierta (BD + API) | `app_nombre` + índice único parcial `(lower(app_nombre), laboratorio_id) WHERE activo`; `apps.service.link` rechaza otra versión activa y permite históricas inactivas | — |
| RN-008 | Cubierta (BD + API + PC) | `permiso_app_grupo.habilitado DEFAULT FALSE`; el vínculo no crea permisos; las ACL de ejecución se generan solo para las apps habilitadas por grupo y el resto se deniega (HU-COM-06) | — |
| RN-009 | Cubierta (PC + API) | ACL de NTFS `deny (X)` por SID de grupo sobre la carpeta de cada app no habilitada; verificado en `sgl-win`; el despliegue y los cambios de permisos se auditan y el bloqueo local queda en `apps.log` (HU-COM-06) | — |
| RN-010 | Cubierta | `auditoria` inmutable + `evento_autenticacion` append-only (login/logout/fallos/403) + consulta de acciones administrativas en `/api/audit/logs` con filtros y UI (HU-COM-12) + triggers UPDATE/DELETE/TRUNCATE + rol `sgl_app` sin privilegios de modificación + sync automático marcado `origen=SISTEMA` + auditoría de usuarios, laboratorios/equipos, grupos, apps, despliegues, políticas y listas blancas de navegación (HU-COM-09) + logon de PC registrado en `sesion_activa` por el agente `SGL-Navegacion-Sesion` (HU-COM-01) | — |
| RN-011 | Cubierta (BD + API + Samba AD) | `grupo.codigo UNIQUE`; validación en `groups.service` y `ldap.findGroupByCode`; `GRP-1A` creado en Samba AD y BD | — |
| RN-012 | Cubierta (BD + API + Samba AD) | `membresia_grupo` N:M; alta/baja por API y sincronización con `member` de Samba AD; múltiple membresía | — |
| RN-013 | Cubierta (API) | `GET /api/policies/users/:id/effective` devuelve la unión de apps de todos los grupos activos del estudiante, agrupada por laboratorio (HU-COM-06) | — |
| RN-014 | Cubierta (BD + API) | FK `ON DELETE CASCADE` en membresías/asignaciones; `groups.service.remove` elimina el grupo en Samba AD y las relaciones, sin borrar usuarios | — |
| RN-015 | Cubierta (API + UI) | `groups.service.addStudent` exige `rol = ESTUDIANTE`; `addTeacher` exige `rol = DOCENTE` y usa `asignacion_docente`; la UI filtra por rol | Trigger de BD como defensa en profundidad |
| RN-016 | Cubierta y verificada en navegación real | `lista_blanca_url` por grupo; `whitelists.service.efectivas` devuelve la unión de los grupos activos; `expandirDominios`/`SOPORTE_POR_SITIO` agregan los CDN de cada sitio; `construirSquidConfig` aplica deny-by-default con ACLs por IP de sesión y grupo; `POST /api/navigation/session` registra la sesión de la PC; firewall del agente bloquea salida directa, QUIC, DNS externo y VPN; pantalla **Listas blancas** (HU-COM-09). Verificado el 2026-12-02 con `7533841` en `sgl-win`: `youtube.com`/`facebook.com` 200, `example.com` 403 | Los dominios de soporte son una lista curada: un sitio nuevo con CDN desconocida requiere agregar su entrada |
| RN-017 | Cubierta (API + UI) | Docente limitado a sus grupos en `/users`, `/dashboard/summary`, `/monitoring/overview`, `/monitoring/sessions` y `/groups`; `monitoring.service.abrirKvm` verifica docente-grupo-estudiante antes de devolver la URL KVM y audita el acceso (HU-COM-10) | — |
| RN-018 | Cubierta (infra) | Samba AD, Docker, MeshCentral y agente Windows operativos; gestión central de inventario y estado | — |
| RN-019 | Parcial (infra, desvío) | `enp0s3` es puente a **Wi-Fi**; `enp0s8` es la red interna `sgl` | Administración por Ethernet (no Wi-Fi); topología física de laboratorio |
| RN-020 | Cubierta (API + PC) | `POST /api/navigation/session` registra usuario, equipo, IP y grupos en `sesion_activa`; `POST /api/navigation/logout` cierra la sesión al logoff (tarea por evento 4647); el panel **Monitoreo** muestra usuario y hora de inicio al docente autorizado (HU-COM-09, HU-COM-10) | — |

**Resumen:** 19 cubiertas · 1 parcial · 0 pendientes.

La única parcial es RN-019 (desvío físico: la administración del entorno de
pruebas va por Wi-Fi y la red de laboratorio es interna virtual).

## Observaciones

1. **RN-007 — resuelto:** se eliminó `uq_vinculo_app_lab`; se añadió `app_nombre` (sincronizado por trigger) y el índice único parcial `ux_vinculo_app_lab_activo (lower(app_nombre), laboratorio_id) WHERE activo = TRUE`. Probado: rechaza dos versiones activas de la misma app, permite históricas inactivas y no bloquea apps distintas.
2. **RN-006:** la regla usa `Instalado/Fallido/Pendiente`; el esquema usa `COMPLETADO/EN_PROCESO/FALLIDO/PENDIENTE`. Mapeo: `COMPLETADO = Instalado`.
3. **RN-015:** el bootstrap respeta la regla, pero la BD todavía no impide por sí sola asignar un docente a `membresia_grupo`. Falta trigger o servicio de asignación.
4. **RN-010:** `auditoria.usuario_id` es `NOT NULL`; las acciones del sistema necesitan un usuario técnico. Los eventos de autenticación usan una tabla separada (`evento_autenticacion`) porque los intentos fallidos pueden no tener usuario.
5. **RN-004/RN-013/RN-016:** la capa de unión de grupos ya existe para aplicaciones (HU-COM-06, `policies.service.efectivos`) y para navegación (HU-COM-09, `whitelists.service.efectivas` y `construirSquidConfig`).
6. **RN-017/RN-020:** HU-COM-14 implementa la consulta y autorización docente; HU-COM-09 registra la sesión de la PC (`POST /api/navigation/session`) y HU-COM-10 agrega el monitoreo con KVM (`/api/monitoring/sessions`, `/sessions/:id/kvm`) y el cierre de sesión (`/api/navigation/logout`).
7. **HU-COM-02 — contraseñas:** Samba AD mantiene la contraseña anterior válida durante `old password allowed period` (60 min por defecto). Se configuró `old password allowed period = 0` en `/etc/samba/smb.conf` para que el cambio sea inmediato; respaldo en `smb.conf.bak-hu02`.
8. **HU-COM-02 — trigger de auditoría:** la migración `03-hu02-auth-fk.sql` permite solo la anonimización de `evento_autenticacion.usuario_id` (`ON DELETE SET NULL`) al eliminar una cuenta; `UPDATE`/`DELETE` generales siguen bloqueados.
9. **HU-COM-01 — alcance:** la parte web (CA-01/02/08/10/11) está cubierta por HU-COM-14 y la parte de PC cliente (CA-04/05/06/07/09) quedó verificada en `sgl-win` unida a `clockwork.local`, con OUs/grupos/GPO por rol, agente de sesión y error genérico de logon.
10. **HU-COM-01 — estado de la PC:** `sgl-win` está en la red interna `sgl` (IP `192.168.100.100`), toma DNS `192.168.100.58`, tiene `PartOfDomain=TRUE` y `klist` con TGT de `SGL-WIN$`.
11. **HU-COM-01 — GPO/sesiones:** `gpresult /r` aplica `SGL-Base` y las GPO de rol se listan con `samba-tool gpo list <usuario> -H ldap://127.0.0.1`; `sesion_activa` acumula 7 sesiones reales registradas por el agente `SGL-Navegacion-Sesion`.
12. **RN-019 — desvío de infraestructura:** el adaptador puente `enp0s3` está sobre Wi-Fi (`Intel Wi-Fi 6 AX201`) y `enp0s8` es una red interna virtual de VirtualBox. Para cumplir RN-019 en producción, la administración y la red de laboratorio deben ir por Ethernet, no por Wi-Fi.
13. **HU-COM-03 — laboratorios/equipos:** CRUD implementado con validación de subred, laboratorio obligatorio, unicidad de MAC/hostname y auditoría. CA-06 (estado desde MeshCentral) está verificado con el agente instalado en `sgl-win`.
14. **MeshCentral:** instalado como servicio systemd en `/opt/meshcentral` (fuera de los 3 contenedores de SGL), publicado en `/mesh/` vía Nginx y con bridge local en `172.18.0.1:4444`. Guía en `docs/meshcentral.md`.
15. **Acceso web tras el cambio de red:** desde el host usar `http://192.168.0.50:8080/`; desde el Win10 en `sgl`, `http://192.168.100.58:8080/`. La IP `192.168.100.58` ya no es alcanzable desde el host porque no está en la red `sgl`.
16. **HU-COM-07 — verificación de integridad:** el backend calcula el SHA-256 del archivo indicado en `ruta_instalador`; las rutas relativas se resuelven contra `APPS_INSTALLERS_DIR` (`/opt/sgl-instaladores`). El binario debe ser legible por el contenedor `sgl-backend`; no se admiten URLs remotas. El directorio debe ser escribible por el usuario
   del backend porque también es el destino de los instaladores subidos (CA-06).

17. **HU-COM-12 — rol de aplicación:** el backend dejó de usar `sgl_user` (superusuario) y conecta como `sgl_app`, con `SELECT/INSERT/UPDATE/DELETE` en el esquema pero solo `SELECT/INSERT` en `auditoria` y `evento_autenticacion`. `DB_APP_PASSWORD` vive en `.env` (600) y `scripts/bootstrap-hu12.sh` aplica la migración 10 y el password. `sgl_user` queda para migraciones/mantenimiento.
18. **HU-COM-12 — sincronizaciones:** el job de MeshCentral marca sus eventos con `detalle.origen='SISTEMA'` y no audita corridas sin cambios. La UI oculta las sincronizaciones de inventario por defecto (`excluir_sincronizacion=1`), pero se pueden mostrar desmarcando el filtro.
19. **HU-COM-12 — instalación limpia:** se corrigió `db/init/01-init.sql` (el `CHECK` de `laboratorio.subred` y el `$$` de la función de truncate, heredados de HU-06) y se validó el init completo en una base temporal `sgl_init_test`, con `sgl_app=ar` sobre `auditoria` y los triggers de UPDATE/DELETE/TRUNCATE. Las columnas de contexto `laboratorio_id`/`equipo_id` no tienen FK para no bloquear el borrado de un laboratorio/equipo con historial.
20. **HU-COM-09 — filtrado de navegación:** Squid corre en el contenedor `sgl-squid` (imagen `ubuntu/squid`, red del host) y escucha en `192.168.100.58:3128`, con `http_access deny all` al final. `google.com` está siempre habilitado para los grupos (`DOMINIOS_BASE`) y `expandirDominios`/`SOPORTE_POR_SITIO` agregan los CDN de cada sitio habilitado (con HTTPS Squid solo ve el host del `CONNECT`, así que sin ellos el navegador recibe el HTML sin CSS). Verificado el 2026-12-02 con la sesión real de `7533841` en `sgl-win`: `www.youtube.com` y `www.facebook.com` → `200`, `static.xx.fbcdn.net` → `302`, `cdn.discordapp.com` → `200`, `example.com` → `403 TCP_DENIED`, IP literal → `403`. La ACL sale de 6 dominios cargados a mano y llega a 22 hosts. El agente consulta la API **a través del proxy** (`-Proxy $proxyUrl`, `NAV_API_BASE=http://dc.clockwork.local:8080/api`, 3 reintentos) porque el firewall del alumno bloquea la salida directa a 8080; con eso el log de la PC registra `sesion registrada: grupos=GRP-1A dominios=22`. El backend publica `/opt/sgl-instaladores/sgl-squid.conf`; `sgl-squid-sync.timer` (cada 10 s) valida el candidato dentro del contenedor con `squid -k parse` y solo entonces escribe la configuración viva (mismo inodo del bind mount) y recarga, por lo que un cambio inválido conserva la configuración anterior. El despliegue en `sgl-win` terminó `COMPLETADO` (`SGL_EXITCODE=0`) y la PC tiene 14 reglas `SGL-Nav-*`: Windows Firewall rechaza un SID suelto en `-LocalUser`, así que el script usa SDDL `D:(A;;CC;;;<SID>)` sobre el SID de cada estudiante activo y deja fuera al SID de administradores; el log registra `aplicado a 2 de 2 usuario(s)`. `NAV_AGENT_KEY` se guarda en `.env` (600) y viaja en el script publicado: debe rotarse si se filtra. La identificación es por IP informada por el agente, acotada a grupos registrados.

## HU-COM-12 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Trazabilidad completa (RN-010/RF-019) | ✓ | `recordAuditEvent` en usuarios, grupos, laboratorios, equipos, apps, despliegues y políticas; `GET /api/audit/logs` + UI |
| CA-02 | Campos de registro (RNF-007) | ✓ | `auditoria.laboratorio_id/equipo_id`, actor, fecha, acción, entidad, IP y detalle |
| CA-03 | Inmutabilidad desde la interfaz | ✓ | `AuditView.vue` solo lectura; sin acciones de edición/borrado |
| CA-04 | Registro automático | ✓ | Llamadas a `recordAuditEvent` dentro de cada servicio crítico |
| CA-05 | Inmutabilidad desde la API | ✓ | Solo `GET /logs` y `GET /events`; triggers de BD para UPDATE/DELETE/TRUNCATE |
| CA-06 | Almacenamiento seguro | ✓ | Backend conecta como `sgl_app` (sin UPDATE/DELETE/TRUNCATE sobre auditoría); PostgreSQL no expuesto |

**Resumen HU-COM-12:** 6 CA cubiertos · 0 pendientes. Las listas blancas de RN-016 quedan cubiertas por HU-COM-09.

**Decisiones de diseño:**
- La consulta de auditoría vive en `audit.service.listAuditLogs` con `findAndCountAll`, joins a usuario/laboratorio/equipo y filtros server-side.
- La inmutabilidad combina tres capas: API de solo lectura, triggers de BD y un rol de aplicación no superusuario.
- La sincronización periódica de MeshCentral se marca `origen=SISTEMA`, omite corridas sin cambios y la UI la oculta por defecto; la sincronización manual queda como `USUARIO`.
- `audit:read` se habilita también para el Admin Técnico (HU-COM-12), manteniendo el acceso del Admin Académico.

## HU-COM-09 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Despliegue local vía MeshCentral | ✓ verificado en PC | Despliegue sobre `sgl-win` → `COMPLETADO`, `SGL_VERSION=43609d34cf1b2fd7`, `SGL_EXITCODE=0` |
| CA-02 | Bloqueo inmediato fuera de lista | ✓ verificado en navegación real | `www.youtube.com`/`www.facebook.com` → `200`, `example.com` → `403 TCP_DENIED`; `http_access deny all` final |
| CA-03 | Resistencia a IP directa / proxy / VPN | ✓ proxy real · ✓ reglas en PC | IP literal → `403 TCP_DENIED`; `deny sgl_numeric_host`; firewall por SID de estudiante (14 reglas `SGL-Nav-*`) |
| CA-04 | Configuración según grupo en sesión | ✓ verificado en PC | `POST /api/navigation/session` desde el agente con `-Proxy` registra `sesion_activa.ip_origen/grupos`, regenera Squid y deja la ACL `src 192.168.100.100` |
| CA-05 | Bloqueo inmediato de dominios no permitidos | ✓ verificado en navegación real | Squid responde `403 TCP_DENIED` (medido con `curl`); el firewall impide la salida directa |
| CA-06 | Resistencia a evasión desde la PC | ✓ verificado en PC | Reglas con `-LocalUser 'D:(A;;CC;;;<SID>)'` (SDDL) + `-RemoteAddress Internet`; log `aplicado a 2 de 2 usuario(s)`; exención solo `S-1-5-32-544` |
| CA-07 | Generación de configuración en backend | ✓ | `whitelists.config` genera Squid, SquidGuard, PAC y script de PC |
| CA-08 | Despliegue por laboratorio y grupo | ✓ | `/generate` + `/generated/:id/deploy`, estado por equipo en `navegacion_despliegue` |
| CA-09 | Redespliegue automático al cambiar lista | ✓ | `programarSincronizacion` + auditoría `REDESPLEGUE_AUTOMATICO` |

**Resumen HU-COM-09:** 9 CA implementados y verificados de extremo a extremo,
incluida la navegación con la sesión real de `7533841` en `sgl-win`
(`youtube.com`/`facebook.com` 200, `example.com` 403). Queda como limitación
conocida que los dominios de soporte (CDN) son una lista curada en
`whitelists.config.js`.

**Decisiones de diseño:**
- El filtrado vive en un Squid central porque una PC puede evadir reglas locales; el firewall local solo garantiza que el tráfico salga por el proxy.
- La configuración se publica como archivo y un timer del host la valida antes de recargar: un error de generación nunca deja el proxy sin servicio.
- La sesión de la PC se registra como `sesion_activa` (reutilizada de HU-COM-01) para que el panel docente y el filtrado compartan la misma fuente.
- Con HTTPS Squid solo ve el host del `CONNECT` (no el `Referer`), por eso cada sitio arrastra sus dominios de soporte/CDN (`SOPORTE_POR_SITIO`) de forma automática.
- La exención de administrador se implementa por SID, igual que en HU-COM-06, para no bloquear la operación del equipo.


## HU-COM-10 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Restricción por grupo (RN-017) | ✓ verificado | `GET /api/monitoring/sessions` filtra por `asignacion_docente`; el docente solo ve sesiones de GRP-1A |
| CA-02 | Cifrado KVM nativo (RNF-002, RNF-008) | ✓ | Enlace temporal `DeviceSharing` de MeshCentral por TLS (`https://192.168.100.58/mesh/sharing?c=…`) |
| CA-03 | Registro de sesión activa (RN-020, RF-014) | ✓ | `sesion_activa` con usuario, equipo, `hora_inicio`, grupos e IP |
| CA-04 | Validación docente-grupo-estudiante | ✓ verificado | `monitoring.service.abrirKvm` verifica membresía + asignación antes de devolver la URL; 403 `KVM_NO_AUTORIZADO` |
| CA-05 | Conexión cifrada | ✓ | HTTPS a través de Nginx (`/mesh/` → MeshCentral); enlace de 60 min |
| CA-06 | Registro de acceso | ✓ verificado | `auditoria`: `EJECUTAR` / `equipo` / `KVM_ACCESO` con hostname, estudiante y uid |
| CA-07 | Evento de inicio/cierre | ✓ verificado | Tarea `SGL-Navegacion-Logout` (evento 4647) ejecuta `-Modo Logout`; `POST /api/navigation/logout` cierra la sesión |
| CA-08 | Datos registrados | ✓ | usuario, PC y hora en `sesion_activa` (logon y logoff) |
| CA-09 | Visible para el docente | ✓ | Pantalla **Monitoreo** con botón "Ver pantalla" por sesión |

**Resumen HU-COM-10:** 9 CA implementados y verificados con la sesión real de
`7533841` en `sgl-win`; `hu10.test.js` 7/7 y suite backend 180/180.

**Decisiones de diseño:**
- El backend autoriza antes de emitir el enlace: MeshCentral no conoce los
  grupos de SGL, así que RN-017 se aplica en `abrirKvm`.
- Se usa el KVM nativo de MeshCentral con **enlaces temporales por equipo**
  (`DeviceSharing`, 60 min, revocado al cerrar sesión) en lugar de cuentas: no hay credenciales extra que
  repartir y el enlace solo abre la PC autorizada.
- El cierre de sesión se detecta con el evento 4647 de Windows para no depender
  de que el estudiante cierre la sesión desde la web.



## HU-COM-11 — estado de criterios de aceptación

| CA | Requisito | Estado | Evidencia |
|---|---|---|---|
| CA-01 | Almacenamiento centralizado | ✓ verificado | Carpetas en `/srv/samba/users/<uid>` del servidor; la PC las monta por SMB (`H:` vía `homeDrive`/`homeDirectory` de AD) |
| CA-02 | Aislamiento y privacidad | ✓ verificado | `0700`, dueño `CLOCKWORK\<uid>`, `valid users = %U`, `hide unreadable`; `smbclient` como `estudiante` no puede ver ni leer la carpeta de `docente` (`ACCESS_DENIED`) |

**Resumen HU-COM-11:** 2 CA verificados en el servidor Samba; sin interfaz web
(la gestión es por carpetas personales de red, como pidió el laboratorio).

## Qué significa "Cubierta (BD)"

La restricción se cumple a nivel de base de datos, pero puede faltar el endpoint o la pantalla que la ejerza. Para dar una RN por terminada se necesita: esquema + servicio/API + UI + prueba.
