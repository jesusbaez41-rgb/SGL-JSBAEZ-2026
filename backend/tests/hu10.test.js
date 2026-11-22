const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMocker } = require('./helpers/mock');

const SERVICE = path.join(__dirname, '../src/modules/monitoring/monitoring.service.js');

const DOCENTE = 'doc-1';
const ADMIN = 'adm-1';
const U1 = 'usr-1';
const U2 = 'usr-2';

function setup() {
  const mocker = createMocker(SERVICE);
  const audit = [];

  const sesiones = [
    {
      id: 'ses-1',
      activa: true,
      usuario_id: U1,
      uid: '7533841',
      estudiante: 'Alumno Uno',
      equipo_id: 'eq-1',
      hostname: 'sgl-win',
      ip_address: '192.168.100.100',
      mesh_agent_id: 'node/mesh/on',
      laboratorio: 'Laboratorio de Redes',
      laboratorio_id: 'lab-1',
      grupos: ['GRP-1A'],
      misGrupos: true,
    },
    {
      id: 'ses-2',
      activa: true,
      usuario_id: U2,
      uid: 'otro',
      estudiante: 'Alumno Dos',
      equipo_id: 'eq-2',
      hostname: 'sgl-pc2',
      ip_address: '192.168.100.101',
      mesh_agent_id: 'node/mesh/otro',
      laboratorio: 'Laboratorio de Redes',
      laboratorio_id: 'lab-1',
      grupos: ['GRP-1B'],
      misGrupos: false,
    },
    {
      id: 'ses-3',
      activa: true,
      usuario_id: U1,
      uid: '7533841',
      estudiante: 'Alumno Uno',
      equipo_id: 'eq-3',
      hostname: 'sgl-pc3',
      ip_address: null,
      mesh_agent_id: null,
      laboratorio: 'Laboratorio de Redes',
      laboratorio_id: 'lab-1',
      grupos: ['GRP-1A'],
      misGrupos: true,
    },
    {
      id: 'ses-4',
      activa: false,
      usuario_id: U1,
      uid: '7533841',
      estudiante: 'Alumno Uno',
      equipo_id: 'eq-1',
      hostname: 'sgl-win',
      ip_address: '192.168.100.100',
      mesh_agent_id: 'node/mesh/on',
      laboratorio: 'Laboratorio de Redes',
      laboratorio_id: 'lab-1',
      grupos: ['GRP-1A'],
      misGrupos: true,
    },
  ];

  const sequelize = {
    query: async (sql, opciones = {}) => {
      const r = opciones.replacements || {};
      if (sql.includes('FROM sesion_activa s') && sql.includes('s.id = :id')) {
        return sesiones.filter((s) => s.id === r.id);
      }
      if (sql.includes('FROM sesion_activa s')) {
        return r.soloDocente ? sesiones.filter((s) => s.misGrupos && s.activa) : sesiones.filter((s) => s.activa);
      }
      if (sql.includes('a.docente_id = :docenteId') && sql.includes('LIMIT 1')) {
        return r.docenteId === DOCENTE && r.usuarioId === U1 ? [{ ok: 1 }] : [];
      }
      if (sql.includes('FROM grupo g')) {
        return [{ id: 'grp-1', codigo: 'GRP-1A', descripcion: null, estudiantes: 1 }];
      }
      return [];
    },
  };

  mocker.mock('../../models', { sequelize });
  mocker.mock('../deployments/deployments.mesh', {
    compartirKvm: async ({ nodeid }) => ({
      ok: true,
      id: 'share-1',
      url: `https://192.168.100.58/mesh/sharing?c=${encodeURIComponent(nodeid)}`,
      minutos: 60,
    }),
  });
  mocker.mock('../audit/audit.service', {
    recordAuditEvent: async (req, evento) => audit.push(evento),
  });

  const service = mocker.load();
  return { service, audit, restore: mocker.restore };
}

function request(rol, id) {
  return { user: { id, rol }, headers: {}, ip: '127.0.0.1', socket: {} };
}

test('HU10-01 el docente solo ve sesiones de sus grupos (RN-017)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('DOCENTE', DOCENTE));
  assert.equal(sesiones.length, 2);
  assert.deepEqual(
    sesiones.map((s) => s.id).sort(),
    ['ses-1', 'ses-3'],
  );
  assert.equal(sesiones.find((s) => s.id === 'ses-1').kvm_disponible, true);
  assert.equal(sesiones.find((s) => s.id === 'ses-3').kvm_disponible, false);
});

test('HU10-02 el administrador ve todas las sesiones activas', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('ADMIN_TECNICO', ADMIN));
  assert.equal(sesiones.length, 3);
});

test('HU10-03 KVM autorizado devuelve enlace temporal TLS y audita (CA-02/CA-06)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const acceso = await ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'ses-1');
  assert.match(acceso.url, /^https:\/\//);
  assert.match(acceso.url, /\/mesh\/sharing\?c=/);
  assert.equal(acceso.cifrado, true);
  assert.equal(acceso.hostname, 'sgl-win');
  assert.equal(acceso.expira_en, 60);

  const evento = ctx.audit.find((e) => e.detalle && e.detalle.operacion === 'KVM_ACCESO');
  assert.ok(evento);
  assert.equal(evento.entidad, 'equipo');
  assert.equal(evento.detalle.hostname, 'sgl-win');
  assert.equal(evento.detalle.enlace_id, 'share-1');
});

test('HU10-04 un docente no puede abrir KVM de otro grupo (CA-01/CA-04)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'ses-2'),
    (err) => err.status === 403 && err.code === 'KVM_NO_AUTORIZADO',
  );
});

test('HU10-05 KVM sin agente MeshCentral devuelve 409', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'ses-3'),
    (err) => err.status === 409 && err.code === 'SIN_AGENTE',
  );
});

test('HU10-06 una sesión cerrada no se puede monitorear', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'ses-4'),
    (err) => err.status === 409 && err.code === 'SESION_CERRADA',
  );
});

test('HU10-07 sesión inexistente devuelve 404', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'no-existe'),
    (err) => err.status === 404 && err.code === 'SESION_NO_ENCONTRADA',
  );
});
