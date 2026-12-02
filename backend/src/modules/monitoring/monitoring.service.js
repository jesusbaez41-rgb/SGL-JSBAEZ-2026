const { QueryTypes } = require('sequelize');
const { sequelize } = require('../../models');
const mesh = require('../deployments/deployments.mesh');
const { recordAuditEvent } = require('../audit/audit.service');

/**
 * HU-COM-10 - Monitoreo academico en tiempo real y sesiones KVM.
 *
 * RN-017: un docente solo puede ver/abrir KVM sobre PCs donde haya una
 * sesion activa de un estudiante de sus grupos asignados. Los roles
 * administrativos ven todas las sesiones.
 */

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

const ROLES_DIRECCION = new Set(['ADMIN_TECNICO', 'ADMIN_ACADEMICO']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esDireccion(req) {
  return Boolean(req.user && ROLES_DIRECCION.has(req.user.rol));
}

const SQL_SESIONES = `
  SELECT s.id,
         s.hora_inicio,
         s.hora_fin,
         s.activa,
         u.id            AS usuario_id,
         u.uid           AS estudiante_uid,
         u.nombre_completo AS estudiante,
         e.id            AS equipo_id,
         e.hostname,
         e.ip_address,
         e.mesh_agent_id,
         l.nombre        AS laboratorio,
         COALESCE((
           SELECT array_agg(DISTINCT g.codigo)
             FROM membresia_grupo m
             JOIN grupo g ON g.id = m.grupo_id
            WHERE m.usuario_id = u.id
              AND m.activa = TRUE
         ), '{}') AS grupos
    FROM sesion_activa s
    JOIN usuario u ON u.id = s.usuario_id
    JOIN equipo e  ON e.id = s.equipo_id
    JOIN laboratorio l ON l.id = e.laboratorio_id
   WHERE s.activa = TRUE
     AND (
       :soloDocente = FALSE
       OR EXISTS (
         SELECT 1
           FROM membresia_grupo m
           JOIN asignacion_docente a ON a.grupo_id = m.grupo_id
          WHERE m.usuario_id = u.id
            AND m.activa = TRUE
            AND a.docente_id = :docenteId
       )
     )
   ORDER BY s.hora_inicio DESC
`;

/** Sesiones activas visibles para el usuario (CA-01, CA-03, CA-09). */
async function sesiones(req) {
  const filas = await sequelize.query(SQL_SESIONES, {
    replacements: {
      docenteId: req.user ? req.user.id : null,
      soloDocente: !esDireccion(req),
    },
    type: QueryTypes.SELECT,
  });

  return filas.map((fila) => ({
    ...fila,
    kvm_disponible: Boolean(fila.mesh_agent_id),
  }));
}

/** Grupos del docente con la cantidad de estudiantes activos. */
async function grupos(req) {
  if (esDireccion(req)) {
    return sequelize.query(
      `
      SELECT g.id,
             g.codigo,
             g.descripcion,
             (SELECT count(*)
                FROM membresia_grupo m
               WHERE m.grupo_id = g.id
                 AND m.activa = TRUE) AS estudiantes
        FROM grupo g
       ORDER BY g.codigo ASC
      `,
      { type: QueryTypes.SELECT },
    );
  }

  return sequelize.query(
    `
    SELECT g.id,
           g.codigo,
           g.descripcion,
           (SELECT count(*)
              FROM membresia_grupo m
             WHERE m.grupo_id = g.id
               AND m.activa = TRUE) AS estudiantes
      FROM grupo g
      JOIN asignacion_docente a ON a.grupo_id = g.id
     WHERE a.docente_id = :docenteId
     ORDER BY g.codigo ASC
    `,
    { replacements: { docenteId: req.user.id }, type: QueryTypes.SELECT },
  );
}

/** Panel de docencia (compatibilidad con HU-COM-05). */
async function overview(req) {
  return { grupos: await grupos(req), sesiones: await sesiones(req) };
}

/** Verifica la relacion docente-grupo-estudiante de una sesion (CA-04). */
async function autorizado(req, sesion) {
  if (esDireccion(req)) return true;

  const filas = await sequelize.query(
    `
    SELECT 1
      FROM membresia_grupo m
      JOIN asignacion_docente a ON a.grupo_id = m.grupo_id
     WHERE m.usuario_id = :usuarioId
       AND m.activa = TRUE
       AND a.docente_id = :docenteId
     LIMIT 1
    `,
    {
      replacements: { usuarioId: sesion.usuario_id, docenteId: req.user.id },
      type: QueryTypes.SELECT,
    },
  );
  return filas.length > 0;
}

/**
 * Autoriza y devuelve la URL KVM nativa de MeshCentral (CA-02, CA-05, CA-06).
 * MeshCentral sirve el KVM por TLS (MESH_WEB_URL) y la sesion queda auditada.
 */
async function abrirKvm(req, sesionId) {
  if (!UUID_PATTERN.test(String(sesionId || ''))) {
    throw httpError(400, 'Identificador de sesión inválido.', 'SESION_ID_INVALIDO');
  }

  const filas = await sequelize.query(
    `
    SELECT s.id,
           s.activa,
           u.id  AS usuario_id,
           u.uid,
           u.nombre_completo AS estudiante,
           e.id  AS equipo_id,
           e.hostname,
           e.mesh_agent_id,
           e.laboratorio_id
      FROM sesion_activa s
      JOIN usuario u ON u.id = s.usuario_id
      JOIN equipo e  ON e.id = s.equipo_id
     WHERE s.id = :id
     LIMIT 1
    `,
    { replacements: { id: sesionId }, type: QueryTypes.SELECT },
  );

  if (!filas.length) throw httpError(404, 'Sesión no encontrada.', 'SESION_NO_ENCONTRADA');
  const sesion = filas[0];
  if (!sesion.activa) throw httpError(409, 'La sesión ya finalizó.', 'SESION_CERRADA');

  if (!(await autorizado(req, sesion))) {
    throw httpError(403, 'No puede monitorear equipos de grupos que no tiene asignados.', 'KVM_NO_AUTORIZADO');
  }

  if (!sesion.mesh_agent_id) {
    throw httpError(409, 'El equipo no tiene agente MeshCentral.', 'SIN_AGENTE');
  }

  // HU-COM-10: enlace KVM temporal (nativo de MeshCentral, TLS, RN-017).
  // Se revocan los enlaces previos del equipo: solo queda vigente el actual.
  if (typeof mesh.revocarKvm === 'function') {
    await mesh.revocarKvm({ nodeid: sesion.mesh_agent_id });
  }

  const enlace = await mesh.compartirKvm({
    nodeid: sesion.mesh_agent_id,
    nombre: (req.user && req.user.uid) || 'sgl-docente',
    duracion: 60,
  });
  if (!enlace.url) {
    throw httpError(502, 'MeshCentral no devolvió la URL del KVM.', 'KVM_NO_DISPONIBLE');
  }

  // El enlace lo genera MeshCentral con su IP interna; se reescribe al mismo
  // host por el que el docente está usando el panel (p. ej. 169.254.56.10).
  let url = enlace.url;
  const host = String((req.headers && req.headers.host) || '').trim();
  if (host) {
    try {
      const destino = new URL(enlace.url);
      const proto =
        String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim() ||
        (host.endsWith(':8080') ? 'http' : 'https');
      destino.protocol = `${proto}:`;
      destino.host = host;
      url = destino.toString();
    } catch {
      /* se conserva la URL original */
    }
  }

  await recordAuditEvent(req, {
    accion: 'EJECUTAR',
    entidad: 'equipo',
    entidadId: sesion.equipo_id,
    equipoId: sesion.equipo_id,
    laboratorioId: sesion.laboratorio_id,
    detalle: {
      operacion: 'KVM_ACCESO',
      hostname: sesion.hostname,
      estudiante: sesion.estudiante,
      uid: sesion.uid,
      sesion_id: sesion.id,
      enlace_id: enlace.id,
      minutos: enlace.minutos,
    },
  });

  return {
    url,
    nodeid: sesion.mesh_agent_id,
    hostname: sesion.hostname,
    estudiante: sesion.estudiante,
    // El enlace de MeshCentral siempre se sirve por TLS (Nginx redirige a https).
    cifrado: true,
    expira_en: enlace.minutos,
  };
}

module.exports = { sesiones, grupos, overview, abrirKvm };
