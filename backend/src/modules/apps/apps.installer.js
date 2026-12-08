const fs = require('fs');
const path = require('path');
const { installersDir } = require('./apps.paths');

/**
 * Detección del tipo de instalador y de sus parámetros silenciosos
 * (HU-COM-08, CA-10).
 *
 * No existe un flag universal: cada motor de instalación usa el suyo.
 * Este módulo mira la extensión y las firmas del binario para elegir el
 * comando correcto, de modo que cualquier instalador subido se ejecute sin
 * intervención manual. Si el administrador definió parámetros propios, esos
 * siempre tienen prioridad (ver `parametrosParaInstalador`).
 */

// Firmas conocidas. El orden importa: los productos con switch propio van
// antes que su motor genérico (AIMP contiene cadenas "nsis" que no aplican).
const REGLAS = Object.freeze([
  {
    tipo: 'aimp',
    parametros: '/AUTO /SILENT',
    // Sólo por producto: "aimp" suelto aparece dentro de otros binarios.
    patrones: [/aimp setup/i, /^aimp[-_. ]/i],
  },
  {
    tipo: '7zip',
    parametros: '/S',
    patrones: [/\b7-?zip\b/i],
  },
  {
    tipo: 'winrar',
    parametros: '/S',
    patrones: [/\bwinrar\b/i],
  },
  {
    tipo: 'nsis',
    parametros: '/S',
    patrones: [/nullsoft/i, /\bnsis\b/i],
  },
  {
    tipo: 'inno',
    parametros:
      '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS',
    patrones: [/inno\s?setup/i, /innosetup/i],
  },
  {
    tipo: 'installshield',
    parametros: '/s /v"/qn"',
    patrones: [/installshield/i],
  },
  {
    tipo: 'wix',
    parametros: '/quiet',
    patrones: [/wixbundle/i, /\bburn\.exe\b/i],
  },
  {
    tipo: 'squirrel',
    parametros: '--silent',
    patrones: [/squirrel/i],
  },
]);

// Para no cargar instaladores gigantes en memoria se leen el encabezado y el
// final del archivo, que es donde viven las firmas de los motores.
const MAX_HEAD_BYTES = 16 * 1024 * 1024;
const MAX_TAIL_BYTES = 1024 * 1024;

/**
 * Resuelve la ruta del instalador contra APPS_INSTALLERS_DIR y rechaza
 * rutas fuera de ese directorio (misma frontera que `apps.checksum`).
 */
function resolverRutaInstalador(ruta) {
  const raw = String(ruta || '').trim();
  if (!raw) return null;
  if (/^(https?|ftp):\/\//i.test(raw)) return null;

  const clean = raw.replace(/^file:\/\//i, '');
  const base = path.resolve(installersDir());
  const absoluta = path.isAbsolute(clean)
    ? path.normalize(clean)
    : path.resolve(base, clean);

  if (absoluta !== base && !absoluta.startsWith(`${base}${path.sep}`)) {
    return null;
  }
  return absoluta;
}

function leerMuestra(filePath) {
  const stats = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');

  try {
    const headSize = Math.min(stats.size, MAX_HEAD_BYTES);
    const head = Buffer.alloc(headSize);
    fs.readSync(fd, head, 0, headSize, 0);

    if (stats.size <= headSize) return head;

    const tailSize = Math.min(stats.size - headSize, MAX_TAIL_BYTES);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, stats.size - tailSize);
    return Buffer.concat([head, tail]);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Devuelve `{ tipo, parametros }` para el instalador indicado.
 *
 * - `.msi`/`.msp`: Windows Installer (`/qn /norestart`).
 * - `.msix`/`.appx` y `.zip`: no se ejecutan con un switch; el administrador
 *   define el comando (se devuelve sin parámetros).
 * - `.exe`: se detecta el motor por firma (NSIS, Inno, InstallShield, WiX,
 *   Squirrel) o por producto (AIMP, 7-Zip, WinRAR).
 * - Desconocido: sin parámetros, para no romper una instalación interactiva.
 */
function detectarInstalador(filePath) {
  const ruta = resolverRutaInstalador(filePath);
  if (!ruta) return { tipo: 'desconocido', parametros: '' };

  const extension = path.extname(ruta).toLowerCase();
  const nombre = path.basename(ruta).toLowerCase();

  if (extension === '.msi' || extension === '.msp') {
    return { tipo: 'msi', parametros: '/qn /norestart' };
  }
  if (extension === '.msix' || extension === '.appx') {
    return { tipo: 'msix', parametros: '' };
  }
  if (extension === '.zip') {
    return { tipo: 'zip', parametros: '' };
  }

  let muestra;
  try {
    muestra = leerMuestra(ruta);
  } catch {
    return { tipo: 'desconocido', parametros: '' };
  }

  // Se buscan firmas en ASCII/Latin-1 y en UTF-16LE: muchos instaladores
  // (por ejemplo AIMP) guardan sus cadenas en UTF-16.
  const texto = `${muestra.toString('latin1')}\n${muestra.toString('utf16le')}`.toLowerCase();

  for (const regla of REGLAS) {
    const coincide = regla.patrones.some(
      (patron) => patron.test(nombre) || patron.test(texto),
    );
    if (coincide) {
      return { tipo: regla.tipo, parametros: regla.parametros };
    }
  }

  return { tipo: 'desconocido', parametros: '' };
}

/** Atajo: sólo los parámetros silenciosos detectados. */
function detectarParametros(filePath) {
  return detectarInstalador(filePath).parametros;
}

/**
 * Parámetros efectivos: los definidos por el administrador tienen prioridad;
 * si no hay, se detectan del archivo.
 */
function parametrosParaInstalador(filePath, propios) {
  const definidos = String(propios || '').trim();
  if (definidos) return definidos;
  return detectarParametros(filePath);
}

module.exports = {
  REGLAS,
  detectarInstalador,
  detectarParametros,
  parametrosParaInstalador,
};
