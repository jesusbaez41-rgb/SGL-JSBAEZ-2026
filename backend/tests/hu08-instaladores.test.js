const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// La detección sólo opera dentro del directorio de instaladores (misma
// frontera que la verificación de checksum).
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'sgl-inst-'));
process.env.APPS_INSTALLERS_DIR = BASE;

const {
  detectarInstalador,
  detectarParametros,
  parametrosParaInstalador,
} = require('../src/modules/apps/apps.installer');

/**
 * HU-COM-08 (CA-10): la detección de parámetros silenciosos debe cubrir los
 * motores de instalación habituales sin intervención manual.
 */

function crearArchivo(nombre, contenido) {
  const ruta = path.join(BASE, nombre);
  fs.writeFileSync(ruta, contenido);
  return ruta;
}

test('MSI usa msiexec en modo silencioso', () => {
  const ruta = crearArchivo('app.msi', 'contenido');
  assert.deepEqual(detectarInstalador(ruta), {
    tipo: 'msi',
    parametros: '/qn /norestart',
  });
});

test('NSIS se detecta por Nullsoft (sin distinguir mayúsculas)', () => {
  const ruta = crearArchivo('nsis.exe', '...nullsoft install system...');
  assert.deepEqual(detectarInstalador(ruta), { tipo: 'nsis', parametros: '/S' });
});

test('Inno Setup usa /VERYSILENT y cierra la app', () => {
  const ruta = crearArchivo('inno.exe', 'Inno Setup Setup Data');
  const detectado = detectarInstalador(ruta);
  assert.equal(detectado.tipo, 'inno');
  assert.match(detectado.parametros, /^\/VERYSILENT/);
  assert.match(detectado.parametros, /\/NORESTART/);
});

test('InstallShield usa /s /v"/qn"', () => {
  const ruta = crearArchivo('is.exe', 'InstallShield Setup');
  assert.deepEqual(detectarInstalador(ruta), {
    tipo: 'installshield',
    parametros: '/s /v"/qn"',
  });
});

test('WiX Burn usa /quiet', () => {
  const ruta = crearArchivo('wix.exe', 'WixBundle Burn engine');
  assert.deepEqual(detectarInstalador(ruta), { tipo: 'wix', parametros: '/quiet' });
});

test('AIMP se detecta por producto y usa /AUTO /SILENT', () => {
  // El binario de AIMP contiene cadenas "nsis" que no son del motor NSIS.
  const ruta = crearArchivo(
    'aimp-5.40.exe',
    'AIMP Setup ... AnsiString ... nsis ... SILENT',
  );
  assert.deepEqual(detectarInstalador(ruta), {
    tipo: 'aimp',
    parametros: '/AUTO /SILENT',
  });
});

test('AIMP se detecta también con firmas en UTF-16', () => {
  const ruta = crearArchivo('setup.exe', Buffer.from('AIMP Setup', 'utf16le'));
  assert.equal(detectarInstalador(ruta).tipo, 'aimp');
});

test('la cadena "aimp" suelta no confunde a otro instalador', () => {
  // VS Code es Inno Setup y su binario contiene "aimp" en datos internos.
  const ruta = crearArchivo('vscode.exe', 'Inno Setup ... aimp ...');
  assert.equal(detectarInstalador(ruta).tipo, 'inno');
});

test('MSIX y ZIP no llevan parámetros de ejecución', () => {
  const msix = crearArchivo('app.msix', 'x');
  const zip = crearArchivo('app.zip', 'x');
  assert.deepEqual(detectarInstalador(msix), { tipo: 'msix', parametros: '' });
  assert.deepEqual(detectarInstalador(zip), { tipo: 'zip', parametros: '' });
});

test('un instalador desconocido no inventa parámetros', () => {
  const ruta = crearArchivo('raro.exe', 'MZ binario sin firmas conocidas');
  assert.deepEqual(detectarInstalador(ruta), {
    tipo: 'desconocido',
    parametros: '',
  });
});

test('un archivo inexistente no rompe la detección', () => {
  assert.deepEqual(detectarInstalador('/no/existe/app.exe'), {
    tipo: 'desconocido',
    parametros: '',
  });
  assert.equal(detectarParametros(null), '');
});

test('los parámetros definidos por el administrador tienen prioridad', () => {
  const ruta = crearArchivo('prioridad.msi', 'contenido');
  assert.equal(
    parametrosParaInstalador(ruta, '/qn /norestart /l*v C:\\log.txt'),
    '/qn /norestart /l*v C:\\log.txt',
  );
  assert.equal(parametrosParaInstalador(ruta, ''), '/qn /norestart');
});
