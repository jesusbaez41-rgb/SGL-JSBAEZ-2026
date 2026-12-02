const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMocker } = require('./helpers/mock');

const SERVICE = path.join(__dirname, '../src/modules/monitoring/monitoring.service.js');

const DOCENTE = 'doc-1';
const DOCENTE2 = 'doc-2';
const ADMIN = 'adm-1';
const U1 = 'usr-1';
const U2 = 'usr-2';
const U3 = 'usr-3';

const DOCENTE_DE = { [U1]: DOCENTE, [U2]: DOCENTE2, [U3]: DOCENTE };

function setup() {
  const mocker = createMocker(SERVICE);
  const audit = [];
  const llamadas = [];

  const sesiones = [
    {
      id: '11111111-1111-4111-8111-111111111111',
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
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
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
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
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
    },
    {
      id: '44444444-4444-4444-8444-444444444444',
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
    },
    {
      id: '55555555-5555-4555-8555-555555555555',
      activa: true,
      usuario_id: U3,
      uid: 'tercero',
      estudiante: 'Alumno Tres',
      equipo_id: 'eq-5',
      hostname: 'sgl-pc5',
      ip_address: '192.168.100.105',
      mesh_agent_id: 'node/mesh/5',
      laboratorio: 'Laboratorio de Redes',
      laboratorio_id: 'lab-1',
      grupos: ['GRP-1A'],
    },
  ];

  const sequelize = {
    query: async (sql, opciones = {}) => {
      const r = opciones.replacements || {};
      if (sql.includes('FROM sesion_activa s') && sql.includes('s.id = :id')) {
        return sesiones.filter((s) => s.id === r.id);
      }
      if (sql.includes('FROM sesion_activa s')) {
        return sesiones.filter(
          (s) => s.activa && (!r.soloDocente || DOCENTE_DE[s.usuario_id] === r.docenteId),
        );
      }
      if (sql.includes('a.docente_id = :docenteId') && sql.includes('LIMIT 1')) {
        return DOCENTE_DE[r.usuarioId] === r.docenteId ? [{ ok: 1 }] : [];
      }
      if (sql.includes('FROM grupo g')) {
        return [{ id: 'grp-1', codigo: 'GRP-1A', descripcion: null, estudiantes: 1 }];
      }
      return [];
    },
  };

  mocker.mock('../../models', { sequelize });
  mocker.mock('../deployments/deployments.mesh', {
    revocarKvm: async () => {
      llamadas.push('revoke');
      return { ok: true, removidos: 0 };
    },
    compartirKvm: async ({ nodeid }) => {
      llamadas.push('share');
      return {
        ok: true,
        id: 'share-1',
        url: `https://192.168.100.58/mesh/sharing?c=${encodeURIComponent(nodeid)}`,
        minutos: 60,
      };
    },
  });
  mocker.mock('../audit/audit.service', {
    recordAuditEvent: async (req, evento) => audit.push(evento),
  });

  const service = mocker.load();
  return { service, audit, llamadas, restore: mocker.restore };
}

function request(rol, id) {
  return { user: { id, rol }, headers: {}, ip: '127.0.0.1', socket: {} };
}

const UUID_INEXISTENTE = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

test('HU10-01 el docente solo ve sesiones de sus grupos (RN-017)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('DOCENTE', DOCENTE));
  assert.deepEqual(
    sesiones.map((s) => s.id).sort(),
    ['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555'],
  );
  assert.equal(sesiones.find((s) => s.id === '11111111-1111-4111-8111-111111111111').kvm_disponible, true);
  assert.equal(sesiones.find((s) => s.id === '33333333-3333-4333-8333-333333333333').kvm_disponible, false);
});

test('HU10-02 el administrador ve todas las sesiones activas', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('ADMIN_TECNICO', ADMIN));
  assert.equal(sesiones.length, 4);
});

test('HU10-03 KVM autorizado devuelve enlace temporal TLS y audita (CA-02/CA-06)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const acceso = await ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '11111111-1111-4111-8111-111111111111');
  assert.match(acceso.url, /^https:\/\//);
  assert.match(acceso.url, /\/mesh\/sharing\?c=/);
  assert.equal(acceso.cifrado, true);
  assert.equal(acceso.expira_en, 60);

  const evento = ctx.audit.find((e) => e.detalle && e.detalle.operacion === 'KVM_ACCESO');
  assert.ok(evento);
  assert.equal(evento.entidad, 'equipo');
  assert.equal(evento.detalle.hostname, 'sgl-win');
  assert.equal(evento.detalle.sesion_id, '11111111-1111-4111-8111-111111111111');
  assert.equal(evento.detalle.uid, '7533841');
  assert.equal(evento.detalle.enlace_id, 'share-1');
});

test('HU10-04 un docente no puede abrir KVM de otro grupo (CA-01/CA-04)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '22222222-2222-4222-8222-222222222222'),
    (err) => err.status === 403 && err.code === 'KVM_NO_AUTORIZADO',
  );
});

test('HU10-05 KVM sin agente MeshCentral devuelve 409', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '33333333-3333-4333-8333-333333333333'),
    (err) => err.status === 409 && err.code === 'SIN_AGENTE',
  );
});

test('HU10-06 una sesión cerrada no se puede monitorear', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '44444444-4444-4444-8444-444444444444'),
    (err) => err.status === 409 && err.code === 'SESION_CERRADA',
  );
});

test('HU10-07 sesión inexistente devuelve 404', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), UUID_INEXISTENTE),
    (err) => err.status === 404 && err.code === 'SESION_NO_ENCONTRADA',
  );
});

test('HU10-08 un docente sin grupos no ve sesiones', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('DOCENTE', 'doc-sin-grupos'));
  assert.deepEqual(sesiones, []);
});

test('HU10-09 un rol desconocido no ve sesiones de otros (deny by default)', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const sesiones = await ctx.service.sesiones(request('SUPERADMIN', 'raro'));
  assert.deepEqual(sesiones, []);
});

test('HU10-10 el administrador puede abrir el KVM de cualquier grupo', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const acceso = await ctx.service.abrirKvm(request('ADMIN_TECNICO', ADMIN), '22222222-2222-4222-8222-222222222222');
  assert.match(acceso.url, /\/mesh\/sharing/);
});

test('HU10-11 el docente con varios grupos puede abrir cualquiera de ellos', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  const uno = await ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '11111111-1111-4111-8111-111111111111');
  const otro = await ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '55555555-5555-4555-8555-555555555555');
  assert.match(uno.url, /\/mesh\/sharing/);
  assert.match(otro.url, /\/mesh\/sharing/);
});

test('HU10-12 un identificador malformado devuelve 400', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), 'abc'),
    (err) => err.status === 400 && err.code === 'SESION_ID_INVALIDO',
  );
});

test('HU10-13 un identificador nulo devuelve 400', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await assert.rejects(
    ctx.service.abrirKvm(request('DOCENTE', DOCENTE), null),
    (err) => err.status === 400 && err.code === 'SESION_ID_INVALIDO',
  );
});

test('HU10-14 antes de crear el enlace se revocan los anteriores', async (t) => {
  const ctx = setup();
  t.after(() => ctx.restore());

  await ctx.service.abrirKvm(request('DOCENTE', DOCENTE), '11111111-1111-4111-8111-111111111111');
  assert.deepEqual(ctx.llamadas, ['revoke', 'share']);
});
