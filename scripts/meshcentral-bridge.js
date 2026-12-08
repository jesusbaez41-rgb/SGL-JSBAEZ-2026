#!/usr/bin/env node
/**
 * Puente MeshCentral -> SGL.
 *
 * Consulta MeshCentral con `meshctrl ListDevices --details` y expone una lista
 * normalizada en http://172.18.0.1:4444/devices para el backend SGL.
 *
 * La variante `--details` incluye `net.netif2`, de donde se obtiene la MAC de
 * la interfaz Ethernet. También incluye el estado del agente, IP, usuario
 * activo, último reporte y sistema operativo.
 *
 * HU-COM-08: además expone POST /desplegar, que sube el instalador al equipo
 * y ejecuta la instalación (o desinstalación) silenciosa con MeshCentral:
 *   - `meshctrl Upload` deja el instalador en una carpeta temporal del PC;
 *   - `meshctrl RunCommand --powershell --reply` ejecuta el comando con
 *     privilegios del agente (servicio de sistema) y devuelve la salida.
 *
 * Variables:
 *   BRIDGE_HOST   (default 172.18.0.1)
 *   BRIDGE_PORT   (default 4444)
 *   BRIDGE_TOKEN  token compartido con el backend (x-api-key)
 *   BRIDGE_CACHE_MS caché en memoria de la lista (default 5000)
 *   MESHCTRL_PATH ruta a meshctrl.js
 *   MESH_URL      URL WebSocket de MeshCentral (ws://127.0.0.1:4433/mesh)
 *   MESH_USER     usuario MeshCentral
 *   MESH_PASS     contraseña MeshCentral
 *   INSTALLERS_DIR  directorio local con los instaladores (default /opt/sgl-instaladores)
 *   REMOTE_TEMP_DIR carpeta temporal en el PC (default C:\Windows\Temp)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const HOST = process.env.BRIDGE_HOST || '172.18.0.1';
const PORT = Number(process.env.BRIDGE_PORT || 4444);
const TOKEN = process.env.BRIDGE_TOKEN || '';
const CACHE_MS = Number(process.env.BRIDGE_CACHE_MS || 5000);
const MESHCTRL_PATH =
  process.env.MESHCTRL_PATH || '/opt/meshcentral/node_modules/meshcentral/meshctrl.js';
const MESH_URL = process.env.MESH_URL || 'ws://127.0.0.1:4433/mesh';
const MESH_USER = process.env.MESH_USER || '';
const MESH_PASS = process.env.MESH_PASS || '';
const INSTALLERS_DIR = process.env.INSTALLERS_DIR || '/opt/sgl-instaladores';
const REMOTE_TEMP_DIR = process.env.REMOTE_TEMP_DIR || 'C:\\Windows\\Temp';
const COMMAND_TIMEOUT_MS = Number(process.env.MESH_COMMAND_TIMEOUT_MS || 240000);
// HU-COM-08: los equipos descargan el instalador por HTTP desde SGL.
const INSTALADORES_URL = process.env.INSTALADORES_URL || 'http://192.168.100.58:8080/instaladores';
// Timeout del instalador en el equipo: evita que un dialogo invisible
// (por ejemplo, un paquete invalido) deje el comando colgado para siempre.
// 10 minutos: alcanza para instaladores grandes (VS Code, suites) y sigue
// cortando un dialogo que nadie va a responder.
const INSTALL_TIMEOUT_MS = Number(process.env.MESH_INSTALL_TIMEOUT_MS || 600000);
// El polling del resultado usa un timeout corto: si el agente esta ocupado
// conviene reintentar pronto y no bloquear el ciclo.
const POLL_TIMEOUT_MS = Number(process.env.MESH_POLL_TIMEOUT_MS || 10000);

let cache = { at: 0, devices: null };

function runMeshctrl(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [MESHCTRL_PATH, ...args],
      { timeout: timeoutMs || COMMAND_TIMEOUT_MS, maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || '').trim() || 'meshctrl falló'));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/** Argumentos comunes de autenticación contra MeshCentral. */
function authArgs() {
  return [
    '--loginuser',
    MESH_USER,
    '--loginpass',
    MESH_PASS,
    '--url',
    MESH_URL,
    '--ignorecert',
  ];
}

function parseJson(text) {
  const trimmed = String(text || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* sigue abajo */
  }

  const startArray = trimmed.indexOf('[');
  const endArray = trimmed.lastIndexOf(']');
  if (startArray >= 0 && endArray > startArray) {
    try {
      return JSON.parse(trimmed.slice(startArray, endArray + 1));
    } catch {
      /* sigue abajo */
    }
  }

  const startObject = trimmed.indexOf('{');
  const endObject = trimmed.lastIndexOf('}');
  if (startObject >= 0 && endObject > startObject) {
    try {
      return JSON.parse(trimmed.slice(startObject, endObject + 1));
    } catch {
      /* sigue abajo */
    }
  }

  throw new Error('No se pudo interpretar la salida JSON de meshctrl');
}

function normalizeMac(value) {
  const raw = String(value || '').trim().replace(/-/g, ':').toUpperCase();
  const match = raw.match(/([0-9A-F]{2}:){5}[0-9A-F]{2}/);
  if (!match) return null;
  return match[0] === '00:00:00:00:00:00' ? null : match[0];
}

function normalizeReport(value) {
  if (value == null) return null;
  const raw = typeof value === 'object' ? value.time ?? value.timeStamp ?? null : value;
  if (raw == null) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function pickIpv4Interfaces(net) {
  const table = net && (net.netif2 || net.netif);
  if (!table || typeof table !== 'object') return [];

  const interfaces = [];
  for (const entries of Object.values(table)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || entry.family !== 'IPv4') continue;
      if (!entry.address || entry.address === '0.0.0.0' || entry.address.startsWith('127.')) continue;
      if (String(entry.status || '').toLowerCase() === 'down') continue;
      interfaces.push(entry);
    }
  }

  return interfaces;
}

function pickIpv4(net) {
  const interfaces = pickIpv4Interfaces(net);
  if (!interfaces.length) return null;

  return (
    interfaces.find((entry) => entry.address === net.defaultRouteIp) ||
    interfaces.find((entry) => normalizeMac(entry.mac)) ||
    interfaces[0] ||
    null
  );
}

function normalizeDevice(device) {
  const node = device.node || device;
  const net = device.net || device.netif || device.netif2 || {};
  const sys = device.sys || device.sysinfo || {};
  const ipv4 = pickIpv4(net);

  const connected =
    node.conn === true ||
    node.conn === 1 ||
    node.conn === '1' ||
    node.connected === true ||
    device.conn === true ||
    device.connected === true;

  const users =
    node.users ||
    node.lusers ||
    node.upnusers ||
    device.users ||
    device.lusers ||
    device.user ||
    null;
  const userText = Array.isArray(users) ? users.filter(Boolean).join(', ') : users;

  const last =
    device.ultimo_reporte ??
    device.lastConnect ??
    node.lastconnect ??
    node.lastConnect ??
    node.agct ??
    (net && net.updateTime) ??
    node.firstconnect ??
    device.firstconnect ??
    null;

  const osinfo = sys.hardware && sys.hardware.windows && sys.hardware.windows.osinfo;

  return {
    nodeid: node._id || node.nodeid || device._id || device.nodeid || null,
    hostname: String(
      node.name || node.rname || node.host || device.name || device.rname || device.hostname || '',
    ).toLowerCase(),
    mac_address:
      normalizeMac(ipv4 && ipv4.mac) ||
      normalizeMac(node.mac) ||
      normalizeMac(device.mac) ||
      normalizeMac(device.mac_address),
    ip_address:
      (ipv4 && ipv4.address) ||
      (net && net.defaultRouteIp) ||
      node.ip ||
      node.host ||
      device.ip ||
      device.ip_address ||
      null,
    estado: device.estado || (connected ? 'ENCENDIDO' : 'APAGADO'),
    ultimo_reporte: normalizeReport(last),
    usuario_actual: device.usuario_actual || userText || null,
    osdesc: node.osdesc || (osinfo ? osinfo.Caption : null),
    groupname: node.groupname || device.groupname || null,
  };
}

async function listDevices() {
  if (cache.devices && Date.now() - cache.at < CACHE_MS) {
    return cache.devices;
  }

  const args = [
    'ListDevices',
    '--details',
    '--loginuser',
    MESH_USER,
    '--loginpass',
    MESH_PASS,
    '--url',
    MESH_URL,
    '--ignorecert',
    '--json',
  ];

  const output = await runMeshctrl(args);
  const parsed = parseJson(output);
  const raw = Array.isArray(parsed) ? parsed : parsed.devices || [];
  const devices = raw.map(normalizeDevice);

  cache = { at: Date.now(), devices };
  return devices;
}

/* ------------------------------------------------------------------ */
/* HU-COM-08: despliegue remoto de instaladores                       */
/* ------------------------------------------------------------------ */

/** Cita un valor para PowerShell (comillas simples escapadas). */
function psQuote(value) {
  return `'${String(value == null ? '' : value).replace(/'/g, "''")}'`;
}

/**
 * Detecta el tipo de instalador leyendo el archivo y devuelve los
 * parametros silenciosos que corresponden a ese tipo.
 *
 * No hay un flag universal: MSI usa msiexec, NSIS /S, Inno Setup
 * /VERYSILENT, InstallShield /s, WiX Burn /quiet y AIMP /AUTO /SILENT.
 * Las firmas se buscan sin distinguir mayusculas y tambien en UTF-16,
 * porque varios instaladores (AIMP entre ellos) guardan sus cadenas asi.
 * Si el administrador definio parametros propios, esos tienen prioridad.
 */
const FIRMAS_INSTALADOR = [
  // Sólo por producto: "aimp" suelto aparece dentro de otros binarios.
  { tipo: 'aimp', parametros: '/AUTO /SILENT', patrones: [/aimp setup/i, /^aimp[-_. ]/i] },
  { tipo: '7zip', parametros: '/S', patrones: [/\b7-?zip\b/i] },
  { tipo: 'winrar', parametros: '/S', patrones: [/\bwinrar\b/i] },
  { tipo: 'nsis', parametros: '/S', patrones: [/nullsoft/i, /\bnsis\b/i] },
  {
    tipo: 'inno',
    parametros:
      '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS',
    patrones: [/inno\s?setup/i],
  },
  { tipo: 'installshield', parametros: '/s /v"/qn"', patrones: [/installshield/i] },
  { tipo: 'wix', parametros: '/quiet', patrones: [/wixbundle/i, /\bburn\.exe\b/i] },
  { tipo: 'squirrel', parametros: '--silent', patrones: [/squirrel/i] },
];

function leerMuestraInstalador(localFile) {
  const tamano = fs.statSync(localFile).size;
  const headSize = Math.min(tamano, 16 * 1024 * 1024);
  const fd = fs.openSync(localFile, 'r');

  try {
    const head = Buffer.alloc(headSize);
    fs.readSync(fd, head, 0, headSize, 0);
    if (tamano <= headSize) return head;

    const tailSize = Math.min(tamano - headSize, 1024 * 1024);
    const tail = Buffer.alloc(tailSize);
    fs.readSync(fd, tail, 0, tailSize, tamano - tailSize);
    return Buffer.concat([head, tail]);
  } finally {
    fs.closeSync(fd);
  }
}

function detectarInstalador(localFile) {
  const extension = path.extname(localFile).toLowerCase();

  if (extension === '.msi' || extension === '.msp') {
    return { tipo: 'msi', parametros: '/qn /norestart' };
  }
  if (extension === '.msix' || extension === '.appx' || extension === '.zip') {
    return { tipo: extension.slice(1), parametros: '' };
  }

  let firma;
  try {
    const buffer = leerMuestraInstalador(localFile);
    firma = `${buffer.toString('latin1')}\n${buffer.toString('utf16le')}`.toLowerCase();
  } catch (err) {
    return { tipo: 'desconocido', parametros: '' };
  }

  const nombre = path.basename(localFile).toLowerCase();
  for (const regla of FIRMAS_INSTALADOR) {
    if (regla.patrones.some((patron) => patron.test(nombre) || patron.test(firma))) {
      return { tipo: regla.tipo, parametros: regla.parametros };
    }
  }

  // Desconocido: sin parametros. Un /S a ciegas puede dejar una ventana
  // abierta y bloquear el despliegue hasta el timeout.
  return { tipo: 'desconocido', parametros: '' };
}

/**
 * Divide los parametros silenciosos en argumentos sueltos.
 */
function splitParams(value) {
  return String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Comando PowerShell de instalación silenciosa (CA-10).
 * El agente de MeshCentral corre como servicio de sistema (CA-09).
 */
function buildInstallCommand({ remotePath, extension, parametros }) {
  const params = splitParams(parametros);

  if (extension === '.msi') {
    const args = ['/i', remotePath, '/qn', '/norestart', ...params].map(psQuote).join(',');
    return (
      `$p = Start-Process -FilePath 'msiexec.exe' ` +
      `-ArgumentList ${args} ` +
      `-PassThru -WindowStyle Hidden; ` +
      `if ($p.WaitForExit(${INSTALL_TIMEOUT_MS})) { $code = $p.ExitCode } else { $p.Kill(); $code = 1603; $motivo = 'TIMEOUT' }`
    );
  }

  const args = params.map(psQuote).join(',');
  const argList = args ? ` -ArgumentList ${args}` : '';
  return (
    `$p = Start-Process -FilePath ${psQuote(remotePath)}${argList} ` +
    `-PassThru -WindowStyle Hidden; ` +
    `if ($p.WaitForExit(${INSTALL_TIMEOUT_MS})) { $code = $p.ExitCode } else { $p.Kill(); $code = 1603; $motivo = 'TIMEOUT' }`
  );
}

/**
 * Crea los accesos directos que el instalador no creo (HU-COM-08, CA-10).
 *
 * Se ejecuta dentro del PowerShell desacoplado, despues del instalador y
 * solo si termino bien. Si el instalador ya dejo un acceso que apunta al
 * ejecutable, no se duplica. Si no se puede ubicar el ejecutable, no se
 * considera un fallo de la instalacion.
 */
function buildShortcutCommand({ nombreApp, rutaEjecutable }) {
  const nombre = String(nombreApp || '').trim();
  const ruta = String(rutaEjecutable || '').trim();
  return `
$sglApp = ${psQuote(nombre)}
$sglExe = ${psQuote(ruta)}
$sglAccesos = @()
$sglAccesosError = ''
if (-not ($sglExe -and (Test-Path $sglExe))) {
  $sglClaves = @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
  $sglEntrada = $null
  if ($sglApp) {
    $sglEntrada = Get-ItemProperty $sglClaves -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.DisplayName -ieq $sglApp -or $_.DisplayName -like ('*' + $sglApp + '*')) } | Sort-Object { $_.DisplayName.Length } | Select-Object -First 1
  }
  $sglCandidatos = @()
  if ($sglEntrada) {
    $sglIcono = [string]$sglEntrada.DisplayIcon
    if ($sglIcono) {
      $sglIcono = $sglIcono.Split(',')[0].Trim([char[]]'"')
      if ($sglIcono -match '\\.exe$' -and (Test-Path $sglIcono)) { $sglCandidatos += $sglIcono }
    }
    $sglLoc = [string]$sglEntrada.InstallLocation
    if ($sglLoc -and (Test-Path $sglLoc)) {
      $sglCandidatos += (Get-ChildItem $sglLoc -Recurse -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '(?i)unins|uninst|setup|install|update|crash|helper|report' } | Sort-Object Length -Descending | Select-Object -First 1 -ExpandProperty FullName)
    }
  }
  if (-not $sglCandidatos -and $sglApp) {
    foreach ($sglBase in @('C:\\Program Files','C:\\Program Files (x86)')) {
      Get-ChildItem $sglBase -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like ('*' + $sglApp + '*') } | ForEach-Object {
        $sglCandidatos += (Get-ChildItem $_.FullName -Recurse -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '(?i)unins|uninst|setup|install|update|crash|helper|report' } | Sort-Object Length -Descending | Select-Object -First 1 -ExpandProperty FullName)
      }
    }
  }
  if ($sglCandidatos) { $sglExe = $sglCandidatos | Select-Object -First 1 }
}
if (($code -eq 0 -or $code -eq 3010) -and $sglExe -and (Test-Path $sglExe)) {
  try {
    $sglNombre = $sglApp
    $sglVi = (Get-Item $sglExe).VersionInfo
    if ($sglVi.ProductName) { $sglNombre = $sglVi.ProductName } elseif ($sglVi.FileDescription) { $sglNombre = $sglVi.FileDescription }
    if (-not $sglNombre) { $sglNombre = [IO.Path]::GetFileNameWithoutExtension($sglExe) }
    $sglNombre = ($sglNombre -replace '[\\\\/:*?"<>|]', ' ').Trim().TrimEnd([char[]]'.')
    if (-not $sglNombre) { $sglNombre = 'Aplicacion' }
    $sglCarpeta = Split-Path -Parent $sglExe
    $sglWs = New-Object -ComObject WScript.Shell
    $sglDestinos = @(
      ('C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\' + $sglNombre + '.lnk'),
      ('C:\\Users\\Public\\Desktop\\' + $sglNombre + '.lnk')
    )
    foreach ($sglDestino in $sglDestinos) {
      $sglExiste = $false
      if (Test-Path $sglDestino) {
        try { if ($sglWs.CreateShortcut($sglDestino).TargetPath -ieq $sglExe) { $sglExiste = $true } } catch { }
      }
      $sglDir = Split-Path -Parent $sglDestino
      if (-not $sglExiste -and (Test-Path $sglDir)) {
        Get-ChildItem $sglDir -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
          try { if ($sglWs.CreateShortcut($_.FullName).TargetPath -ieq $sglExe) { $sglExiste = $true } } catch { }
        }
      }
      if (-not $sglExiste) {
        $sglLnk = $sglWs.CreateShortcut($sglDestino)
        $sglLnk.TargetPath = $sglExe
        $sglLnk.WorkingDirectory = $sglCarpeta
        $sglLnk.IconLocation = $sglExe + ',0'
        $sglLnk.Description = $sglNombre
        $sglLnk.Save()
        if (Test-Path $sglDestino) { $sglAccesos += $sglDestino }
      }
    }
  } catch {
    $sglAccesosError = $_.Exception.Message
  }
}
$accesos = ($sglAccesos -join '|')
$accesosError = $sglAccesosError
`.trim();
}

/**
 * Comando PowerShell de desinstalación (CA-04).
 *
 * Para MSI se usa `msiexec /x`. Para EXE se busca el desinstalador real en
 * el equipo (registro de "Agregar o quitar programas", la carpeta de
 * `ruta_ejecutable` o Program Files) porque volver a ejecutar el instalador
 * no desinstala. Al desinstalador se le aplica el switch silencioso del
 * mismo tipo detectado para la instalación (NSIS /S, Inno /VERYSILENT,
 * AIMP /AUTO /SILENT…), salvo que ya traiga uno.
 */
function buildUninstallCommand({
  remotePath,
  extension,
  parametros,
  comandoDesinstalacion,
  nombreApp,
  rutaEjecutable,
}) {
  const custom = String(comandoDesinstalacion || '').trim();
  if (custom) return custom;

  if (extension === '.msi') {
    // `/qn /norestart` ya vienen en la base; se agregan solo los extra
    // (por ejemplo `/l*v C:\log.txt`) para no duplicar argumentos.
    const base = ['/x', remotePath, '/qn', '/norestart'];
    const extra = splitParams(parametros).filter(
      (p) => !base.some((b) => b.toLowerCase() === p.toLowerCase()),
    );
    const args = [...base, ...extra].map(psQuote).join(',');
    return (
      `$p = Start-Process -FilePath 'msiexec.exe' ` +
      `-ArgumentList ${args} ` +
      `-PassThru -WindowStyle Hidden; ` +
      `if ($p.WaitForExit(${INSTALL_TIMEOUT_MS})) { $code = $p.ExitCode; if ($code -eq 1605) { $code = 0 } } else { $p.Kill(); $code = 1603 }`
    );
  }

  const nombre = String(nombreApp || '').trim();
  const ruta = String(rutaEjecutable || '').trim();
  const silencio = String(parametros || '').trim();
  const espera = `if ($p.WaitForExit(${INSTALL_TIMEOUT_MS})) { $code = $p.ExitCode } else { $p.Kill(); $code = 1603; $motivo = 'TIMEOUT' }`;

  return [
    `$sglNombre = ${psQuote(nombre)}`,
    `$sglRuta = ${psQuote(ruta)}`,
    `$sglSilencio = ${psQuote(silencio)}`,
    `$sglClaves = @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')`,
    '$sglEntrada = $null',
    'if ($sglNombre) { $sglEntrada = Get-ItemProperty $sglClaves -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.DisplayName -ieq $sglNombre -or $_.DisplayName -like (\'*\' + $sglNombre + \'*\')) } | Sort-Object { $_.DisplayName.Length } | Select-Object -First 1 }',
    "$sglCmd = ''",
    'if ($sglEntrada) { $sglCmd = [string]$sglEntrada.QuietUninstallString; if (-not $sglCmd) { $sglCmd = [string]$sglEntrada.UninstallString } }',
    "$sglNombres = @('unins000.exe','unins001.exe','uninst.exe','uninst001.exe','uninstall.exe','Uninstall.exe')",
    'if (-not $sglCmd -and $sglRuta -and (Test-Path $sglRuta)) { $sglDir = Split-Path -Parent $sglRuta; foreach ($n in $sglNombres) { $c = Join-Path $sglDir $n; if (Test-Path $c) { $sglCmd = $c; break } } }',
    'if (-not $sglCmd -and $sglNombre) { $sglDir = Get-ChildItem @(\'C:\\Program Files\',\'C:\\Program Files (x86)\') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like (\'*\' + $sglNombre + \'*\') } | Select-Object -First 1; if ($sglDir) { foreach ($n in $sglNombres) { $c = Join-Path $sglDir.FullName $n; if (Test-Path $c) { $sglCmd = $c; break } } } }',
    '$code = 1',
    "$motivo = ''",
    // La cadena if/elseif/else va en un solo elemento: si se unieran con ';'
    // quedaría `}; elseif`, que PowerShell no acepta.
    "if (-not $sglCmd) { $motivo = 'NO_ENCONTRADO'; $code = 0 } " +
      "elseif ($sglCmd -match '(?i)msiexec') { $sglGuid = [regex]::Match($sglCmd, '\\{[0-9A-Fa-f-]{36}\\}').Value; if (-not $sglGuid) { $motivo = 'MSI_SIN_CODIGO' } else { $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/x', $sglGuid, '/qn', '/norestart') -PassThru -WindowStyle Hidden; " +
      espera +
      ' } } ' +
      'else { ' +
      "if ($sglCmd -match '^\\s*\"([^\"]+)\"\\s*(.*)$') { $sglExe = $matches[1]; $sglArgs = $matches[2].Trim() } " +
      "elseif ($sglCmd -match '^\\s*(\\S+?\\.exe)\\s*(.*)$') { $sglExe = $matches[1]; $sglArgs = $matches[2].Trim() } " +
      "else { $sglExe = $sglCmd; $sglArgs = '' }; " +
      "if ($sglExe -match '(?i)unins\\d*\\.exe$') { $sglArgs = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' } " +
      "elseif (-not $sglArgs) { if ($sglSilencio) { $sglArgs = $sglSilencio } }; " +
      '$sglArgList = @(); if ($sglArgs) { $sglArgList = @($sglArgs) }; ' +
      // Si la app esta abierta el desinstalador no puede borrar sus archivos
      // y devuelve error. Se cierran solo los procesos que corren desde la
      // carpeta de la aplicacion (no se toca nada mas).
      "$sglDirApp = ''; " +
      'if ($sglEntrada -and $sglEntrada.InstallLocation) { $sglDirApp = [string]$sglEntrada.InstallLocation }; ' +
      'if (-not $sglDirApp) { $sglDirApp = Split-Path -Parent $sglExe }; ' +
      'if ($sglDirApp -and (Test-Path $sglDirApp)) { Get-Process -ErrorAction SilentlyContinue | ForEach-Object { try { if ($_.Path -and $_.Path.StartsWith($sglDirApp, [StringComparison]::OrdinalIgnoreCase)) { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } } catch { } }; Start-Sleep -Seconds 2 }; ' +
      'if (Test-Path $sglExe) { $p = Start-Process -FilePath $sglExe -ArgumentList $sglArgList -PassThru -WindowStyle Hidden; ' +
      espera +
      // Un uninstaller puede devolver != 0 aunque haya desinstalado: si la
      // entrada del registro ya no existe, se considera exitoso.
      '; if ($code -ne 0) { $sglQueda = Get-ItemProperty $sglClaves -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and ($_.DisplayName -ieq $sglNombre -or $_.DisplayName -like (\'*\' + $sglNombre + \'*\')) } | Select-Object -First 1; if (-not $sglQueda) { $code = 0 } } ' +
      " } else { $motivo = 'EJECUTABLE_NO_ENCONTRADO' } }",
  ].join('; ');
}

/** Extrae el código de salida que reporta el script remoto. */
function parseExitCode(output) {
  const text = String(output || '');
  const match = text.match(/SGL_EXITCODE=(-?\d+)/);
  if (match) return Number(match[1]);
  return null;
}

/**
 * Detecta que el agente no está conectado. MeshCentral encola la orden
 * para un equipo apagado pero no la ejecuta: el despliegue debe quedar
 * PENDIENTE, no completado (CA-02).
 */
function equipoSinConexion(texto) {
  const t = String(texto || '').toLowerCase();
  return (
    t.includes('agent not connected') ||
    t.includes('unable to route') ||
    t.includes('not connected') ||
    t.includes('device is offline')
  );
}

/** Sube un archivo local al equipo objetivo. */
async function uploadToDevice(nodeid, localFile, targetDir) {
  const args = [
    'Upload',
    '--id',
    nodeid,
    '--file',
    localFile,
    '--target',
    targetDir,
    ...authArgs(),
    '--json',
  ];
  const output = await runMeshctrl(args);
  if (equipoSinConexion(output)) {
    throw new Error('El equipo no está conectado en MeshCentral (agente apagado).');
  }
  return output;
}

/** Ejecuta un comando en el equipo y devuelve la salida del agente. */
async function runCommandOnDevice(nodeid, command, timeoutMs) {
  const args = [
    'RunCommand',
    '--id',
    nodeid,
    '--run',
    command,
    '--powershell',
    '--reply',
    ...authArgs(),
  ];
  return runMeshctrl(args, timeoutMs);
}

/**
 * Sube el instalador al equipo y devuelve la ruta remota.
 * Es la fase 1 del despliegue: el backend la usa para mostrar el avance.
 */
async function subirAlEquipo(nodeid, instalador, instaladorParametros) {
  const raw = String(instalador || '').trim();
  if (!raw) throw new Error('Falta la ruta del instalador');

  const localFile = path.isAbsolute(raw) ? raw : path.join(INSTALLERS_DIR, raw);
  if (!fs.existsSync(localFile)) throw new Error('No se encontró el instalador en el servidor');

  const fileName = path.basename(localFile);
  // La PC lo descarga directo del servidor por HTTP: no depende del upload
  // de MeshCentral (que en este agente cierra la conexión).
  const url = `${INSTALADORES_URL.replace(/\/$/, '')}/${encodeURIComponent(fileName)}`;

  const detectado = detectarInstalador(localFile);
  const propios = String(instaladorParametros || '').trim();

  return {
    ok: true,
    ruta_remota: `${REMOTE_TEMP_DIR}\\${fileName}`,
    url_descarga: url,
    nombre_archivo: fileName,
    extension: path.extname(localFile).toLowerCase(),
    tipo_instalador: detectado.tipo,
    parametros: propios || detectado.parametros,
    tamano: fs.statSync(localFile).size,
  };
}

/**
 * Ejecuta un comando en el equipo y devuelve la salida del agente.
 * Es la fase 2 del despliegue.
 */
async function ejecutarEnEquipo(nodeid, comando) {
  const salida = await runCommandOnDevice(nodeid, comando);

  if (equipoSinConexion(salida)) {
    return {
      ok: false,
      codigo: null,
      error: 'EQUIPO_APAGADO',
      salida: String(salida || '').trim(),
    };
  }

  const codigo = parseExitCode(salida);
  if (codigo === null) {
    return {
      ok: false,
      codigo: null,
      error: 'SIN_EJECUCION',
      salida: String(salida || '').trim(),
    };
  }

  return {
    // 3010 = instalado pero requiere reinicio: la instalación fue correcta.
    ok: codigo === 0 || codigo === 3010,
    codigo,
    salida: String(salida || '').trim(),
  };
}

/**
 * Ejecuta el despliegue completo de un instalador en un equipo.
 * - INSTALAR: sube el archivo y lanza el instalador en modo silencioso.
 * - DESINSTALAR: lanza el comando de desinstalacion definido para la app.
 */
async function deployToDevice(payload) {
  const nodeid = String(payload.nodeid || '').trim();
  if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');

  const tipo = String(payload.tipo || 'INSTALAR').toUpperCase();
  const parametros = String(payload.parametros || '').trim();
  const instalador = String(payload.instalador || '').trim();

  const subida =
    tipo === 'INSTALAR'
      ? await subirAlEquipo(nodeid, instalador, parametros)
      : null;

  const remotePath = subida
    ? subida.ruta_remota
    : String(payload.ruta_remota || instalador || '').trim();
  const extension = subida
    ? subida.extension
    : path.extname(remotePath).toLowerCase();

  // HU-COM-08 (CA-10): si el payload no trae parametros, se usan los que
  // detecto subirAlEquipo segun el tipo de instalador.
  const parametrosFinales = (subida && subida.parametros) || parametros;

  const command =
    tipo === 'INSTALAR'
      ? buildInstallCommand({ remotePath, extension, parametros: parametrosFinales })
      : buildUninstallCommand({
          remotePath,
          extension,
          parametros: parametrosFinales,
          comandoDesinstalacion: payload.comando_desinstalacion,
          nombreApp: payload.nombre_app,
          rutaEjecutable: payload.ruta_ejecutable,
        });

  const resultado = await ejecutarEnEquipo(nodeid, command);
  return Object.assign({}, resultado, { comando: command, instalador: subida });
}


/**
 * Aplica los permisos de ejecucion por grupo (HU-COM-06, CA-03).
 *
 * Windows 10 Pro no incluye AppLocker (no existe AppIDSvc), asi que el
 * bloqueo se hace con ACLs de NTFS: deny (X) sobre las carpetas de apps que
 * el grupo no tiene habilitadas. Se ejecuta ahora y en cada arranque.
 */
async function aplicarApps(nodeid, scriptFile, version) {
  const urlScript = `${INSTALADORES_URL.replace(/\/$/, '')}/${encodeURIComponent(
    scriptFile || 'sgl-apps.ps1',
  )}`;
  const ruta = 'C:\\ProgramData\\SGL\\SGL-Apps.ps1';

  const comando = [
    "$ErrorActionPreference='Stop'",
    "New-Item -ItemType Directory -Force -Path 'C:\\ProgramData\\SGL' | Out-Null",
    `Invoke-WebRequest -Uri '${urlScript}' -OutFile '${ruta}' -UseBasicParsing`,
    // La politica anterior restringia el shell (Inicio, busqueda, Panel de
    // control): se retira para no romper Windows.
    "Unregister-ScheduledTask -TaskName 'SGL-Lockdown' -Confirm:$false -ErrorAction SilentlyContinue",
    "Remove-Item 'C:\\ProgramData\\SGL\\SGL-Lockdown.ps1' -Force -ErrorAction SilentlyContinue",
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${ruta}'`,
    "$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\\ProgramData\\SGL\\SGL-Apps.ps1'",
    "$p = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest",
    "$t = New-ScheduledTaskTrigger -AtStartup",
    "Register-ScheduledTask -TaskName 'SGL-Apps' -Action $a -Principal $p -Trigger $t -Force | Out-Null",
    `Write-Output 'SGL_VERSION=${String(version || '').replace(/[^a-zA-Z0-9.-]/g, '')}'`,
    "Write-Output 'SGL_EXITCODE=0'",
  ].join('; ');

  return runCommandOnDevice(nodeid, comando, 90000);
}

/**
 * HU-COM-10: revoca todos los enlaces KVM de un equipo. Se usa al cerrar la
 * sesión del estudiante y al iniciar una nueva, para que un docente no pueda
 * ver una sesión distinta a la que autorizó.
 */
async function revocarEnlacesKvm({ nodeid }) {
  const salida = await runMeshctrl(
    ['DeviceSharing', '--id', nodeid, '--json', ...authArgs()],
    30000,
  );

  // meshctrl imprime un array inspeccionado (publicid: '...'), no JSON puro.
  const ids = [
    ...String(salida || '').matchAll(/publicid['"]?\s*[:=]\s*['"]([^'"]+)['"]/g),
  ].map((coincidencia) => coincidencia[1]);

  for (const id of ids) {
    await runMeshctrl(
      ['DeviceSharing', '--id', nodeid, '--remove', id, ...authArgs()],
      30000,
    );
  }

  return { removidos: ids.length };
}

/**
 * HU-COM-10: crea un enlace temporal de KVM para un equipo autorizado.
 * El enlace es nativo de MeshCentral (TLS) y caduca solo.
 */
async function crearEnlaceKvm({ nodeid, nombre, duracion }) {
  const minutos = Math.min(Math.max(Number(duracion) || 120, 5), 480);
  const salida = await runMeshctrl(
    [
      'DeviceSharing',
      '--id',
      nodeid,
      '--add',
      String(nombre || 'sgl-docente').slice(0, 40),
      '--duration',
      String(minutos),
      ...authArgs(),
    ],
    30000,
  );

  const id = (salida.match(/^ID:\s*(\S+)/m) || [])[1] || null;
  const url = (salida.match(/^URL:\s*(\S+)/m) || [])[1] || null;
  if (!url) throw new Error('MeshCentral no devolvió la URL del KVM');
  return { id, url, minutos };
}

/**
 * Aplica una política AppLocker en el equipo (HU-COM-06).
 * Guarda el XML, habilita el servicio AppIDSvc y aplica la política local.
 */
async function aplicarNavegacion(nodeid, scriptFile, version) {
  const urlScript = `${INSTALADORES_URL.replace(/\/$/, '')}/${encodeURIComponent(
    scriptFile || 'sgl-navegacion.ps1',
  )}`;
  const ruta = 'C:\\ProgramData\\SGL\\SGL-Navegacion.ps1';

  const comando = [
    "$ErrorActionPreference='Stop'",
    "New-Item -ItemType Directory -Force -Path 'C:\\ProgramData\\SGL' | Out-Null",
    `Invoke-WebRequest -Uri '${urlScript}' -OutFile '${ruta}' -UseBasicParsing`,
    // CA-06: el firewall se aplica como SYSTEM al arrancar y ahora mismo.
    "$fw = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\\ProgramData\\SGL\\SGL-Navegacion.ps1 -Modo Firewall'",
    "$fwUser = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest",
    "$fwTrigger = New-ScheduledTaskTrigger -AtStartup",
    "Register-ScheduledTask -TaskName 'SGL-Navegacion-Firewall' -Action $fw -Principal $fwUser -Trigger $fwTrigger -Force | Out-Null",
    // CA-04: al iniciar sesión se registra el usuario y se configura el proxy.
    "$ses = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\\ProgramData\\SGL\\SGL-Navegacion.ps1 -Modo Sesion'",
    "$sesUser = New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545' -RunLevel Limited",
    "$sesTrigger = New-ScheduledTaskTrigger -AtLogOn",
    "Register-ScheduledTask -TaskName 'SGL-Navegacion-Sesion' -Action $ses -Principal $sesUser -Trigger $sesTrigger -Force | Out-Null",
    "Start-ScheduledTask -TaskName 'SGL-Navegacion-Firewall' -ErrorAction SilentlyContinue",
    `Write-Output 'SGL_VERSION=${String(version || '').replace(/[^a-zA-Z0-9.-]/g, '')}'`,
    "Write-Output 'SGL_EXITCODE=0'",
  ].join('; ');

  return runCommandOnDevice(nodeid, comando, 60000);
}

async function aplicarPolitica(nodeid, xml, nombre, scriptFile, xmlFile) {
  const base64 = Buffer.from(String(xml || ''), 'utf8').toString('base64');
  const destino = `${REMOTE_TEMP_DIR}\\sgl-politica-${nombre || 'actual'}.xml`;

  const urlScript = scriptFile
    ? `${INSTALADORES_URL.replace(/\/$/, '')}/${encodeURIComponent(scriptFile)}`
    : null;
  const urlXml = xmlFile
    ? `${INSTALADORES_URL.replace(/\/$/, '')}/${encodeURIComponent(xmlFile)}`
    : null;

  const comando = [
    "$ErrorActionPreference='Stop'",
    urlXml
      ? `Invoke-WebRequest -Uri '${urlXml}' -OutFile '${destino}' -UseBasicParsing`
      : `$xml = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64}'))`,
    urlXml ? null : `Set-Content -Path '${destino}' -Value $xml -Encoding UTF8`,
    urlXml ? null : null,
    urlScript ? "New-Item -ItemType Directory -Force -Path 'C:\\ProgramData\\SGL' | Out-Null" : null,
    urlScript ? `Invoke-WebRequest -Uri '${urlScript}' -OutFile 'C:\\ProgramData\\SGL\\SGL-Lockdown.ps1' -UseBasicParsing` : null,
    urlScript ? "$accion = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\\ProgramData\\SGL\\SGL-Lockdown.ps1'" : null,
    urlScript ? "$principal = New-ScheduledTaskPrincipal -GroupId 'S-1-5-32-545' -RunLevel Limited" : null,
    urlScript ? "Register-ScheduledTask -TaskName 'SGL-Lockdown' -Action $accion -Principal $principal -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Force | Out-Null" : null,
    "Start-Service -Name AppIDSvc -ErrorAction SilentlyContinue",
    `Set-AppLockerPolicy -XmlPolicy '${destino}' -ErrorAction Stop`,
    "Write-Output 'SGL_EXITCODE=0'",
  ].filter(Boolean).join('; ');

  return runCommandOnDevice(nodeid, comando, 60000);
}

/**
 * Lanza la instalacion DESACOPLADA del agente.
 *
 * El agente de MeshCentral tiene un solo slot de comandos: si un
 * instalador se cuelga, rechaza todo lo demas. Por eso el comando que se
 * envia termina en ~1 segundo: inicia un PowerShell aparte que ejecuta el
 * instalador, espera el resultado y lo deja en un archivo. Luego el
 * backend consulta ese archivo con comandos cortos.
 */
function lanzarDesacoplado(nodeid, comandoInstalacion, resultadoPath, descarga) {
  const sufijo = path.basename(resultadoPath).replace('sgl-res-', '').replace('.txt', '');
  const interno = [
    "$ErrorActionPreference='SilentlyContinue'",
    `Remove-Item '${resultadoPath}' -Force`,
    "$motivo = ''",
    "$accesos = ''",
    "$accesosError = ''",
    descarga
      ? [
          "$ProgressPreference='SilentlyContinue'",
          `$destino = '${descarga.destino}'`,
          `$tamano = ${Number(descarga.tamano || 0)}`,
          "$bajar = $true",
          "if ((Test-Path $destino) -and ((Get-Item $destino).Length -eq $tamano)) { $bajar = $false }",
          `if ($bajar) { Invoke-WebRequest -Uri '${descarga.url}' -OutFile $destino -UseBasicParsing }`,
        ].join('; ')
      : null,
    comandoInstalacion,
    "Set-Content -Path '" + resultadoPath + "' -Value ('SGL_EXITCODE=' + $code + \"`nSGL_MOTIVO=$motivo\" + \"`nSGL_ACCESOS=$accesos\" + \"`nSGL_ACCESOS_ERROR=$accesosError\") -Encoding ASCII",
  ].filter(Boolean).join('; ');

  // -EncodedCommand evita todos los problemas de comillas.
  const b64 = Buffer.from(interno, 'utf16le').toString('base64');
  // Redirigir stdout/stderr a archivos reales evita que el proceso hijo
  // herede los pipes del agente y lo deje ocupado (un solo slot de comandos).
  const outFile = `${REMOTE_TEMP_DIR}\\sgl-out-${sufijo}.log`;
  const errFile = `${REMOTE_TEMP_DIR}\\sgl-err-${sufijo}.log`;
  const lanzador =
    `Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-WindowStyle','Hidden','-EncodedCommand','${b64}' ` +
    `-WindowStyle Hidden -RedirectStandardOutput '${outFile}' -RedirectStandardError '${errFile}'; ` +
    `Write-Output 'SGL_EXITCODE=0'`;

  return runCommandOnDevice(nodeid, lanzador);
}
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Cuerpo demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'sgl-mesh-bridge',
      cached: Boolean(cache.devices),
      cache_age_ms: cache.devices ? Date.now() - cache.at : null,
    });
    return;
  }

  if (!TOKEN || req.headers['x-api-key'] !== TOKEN) {
    sendJson(res, 401, { error: 'API key inválida' });
    return;
  }

  if (url.pathname === '/devices') {
    try {
      const devices = await listDevices();
      sendJson(res, 200, { devices });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-08: despliegue remoto de instaladores.
  if (url.pathname === '/desplegar' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const result = await deployToDevice(body);
      sendJson(res, result.ok ? 200 : 500, result);
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-08 fase 1: enviar el instalador al equipo.
  if (url.pathname === '/subir' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const resultado = await subirAlEquipo(nodeid, body.instalador, body.parametros);
      sendJson(res, 200, resultado);
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-08 fase 2: ejecutar el instalador en el equipo.
  if (url.pathname === '/ejecutar' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const remotePath = String(body.ruta_remota || '').trim();
      const extension = path.extname(remotePath).toLowerCase();
      const parametros = String(body.parametros || '').trim();
      const tipo = String(body.tipo || 'INSTALAR').toUpperCase();

      const command =
        tipo === 'INSTALAR'
          ? [
              buildInstallCommand({ remotePath, extension, parametros }),
              // CA-10: si el instalador no crea accesos directos, se crean
              // acá (Menú Inicio y escritorio público).
              buildShortcutCommand({
                nombreApp: body.nombre_app,
                rutaEjecutable: body.ruta_ejecutable,
              }),
            ].join('; ')
          : buildUninstallCommand({
              remotePath,
              extension,
              parametros,
              comandoDesinstalacion: body.comando_desinstalacion,
              nombreApp: body.nombre_app,
              rutaEjecutable: body.ruta_ejecutable,
            });

      const resultadoId = String(body.resultado_id || '').replace(/[^a-zA-Z0-9-]/g, '');
      if (!resultadoId) throw new Error('Falta el identificador de resultado');
      const resultadoPath = `${REMOTE_TEMP_DIR}\\sgl-res-${resultadoId}.txt`;
      const urlDescarga = String(body.url_descarga || '').trim();

      // El MSI también se descarga al desinstalar: `msiexec /x` necesita el
      // paquete en la PC (los EXE usan su desinstalador del registro).
      const descarga =
        (tipo === 'INSTALAR' || extension === '.msi') && urlDescarga && remotePath
          ? { url: urlDescarga, destino: remotePath, tamano: body.tamano_instalador || 0 }
          : null;

      await lanzarDesacoplado(nodeid, command, resultadoPath, descarga);
      sendJson(res, 200, {
        ok: true,
        pendiente: true,
        codigo: null,
        salida: 'Instalación lanzada en el equipo.',
        comando: command,
        resultado_id: resultadoId,
      });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-06: aplicar una política AppLocker en el equipo.
  if (url.pathname === '/politica' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const salida = await aplicarPolitica(
        nodeid,
        body.xml,
        body.nombre,
        body.script_file,
        body.xml_file,
      );

      if (equipoSinConexion(salida)) {
        sendJson(res, 200, { ok: false, error: 'EQUIPO_APAGADO', salida: String(salida || '').trim() });
        return;
      }

      const codigo = parseExitCode(salida);
      sendJson(res, 200, {
        ok: codigo === 0,
        codigo,
        salida: String(salida || '').trim(),
      });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-09: aplica la configuración de navegación (firewall + proxy).
  if (url.pathname === '/navegacion' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const salida = await aplicarNavegacion(nodeid, body.script_file, body.version);

      if (equipoSinConexion(salida)) {
        sendJson(res, 200, { ok: false, error: 'EQUIPO_APAGADO', salida: String(salida || '').trim() });
        return;
      }

      const codigo = parseExitCode(salida);
      sendJson(res, 200, {
        ok: codigo === 0,
        codigo,
        salida: String(salida || '').trim(),
      });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-06: permisos de ejecucion por grupo (ACL por SID).
  if (url.pathname === '/apps' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const salida = await aplicarApps(nodeid, body.script_file, body.version);

      if (equipoSinConexion(salida)) {
        sendJson(res, 200, { ok: false, error: 'EQUIPO_APAGADO', salida: String(salida || '').trim() });
        return;
      }

      const codigo = parseExitCode(salida);
      sendJson(res, 200, {
        ok: codigo === 0,
        codigo,
        salida: String(salida || '').trim(),
      });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-10: enlace KVM temporal para un equipo autorizado.
  if (url.pathname === '/kvm' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const enlace = await crearEnlaceKvm({
        nodeid,
        nombre: body.nombre,
        duracion: body.duracion,
      });
      sendJson(res, 200, { ok: true, ...enlace });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-10: revocar los enlaces KVM de un equipo.
  if (url.pathname === '/kvm/revoke' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      const resultado = await revocarEnlacesKvm({ nodeid });
      sendJson(res, 200, { ok: true, ...resultado });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-08 fase 3: leer el resultado de la instalación desacoplada.
  if (url.pathname === '/resultado' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      const resultadoId = String(body.resultado_id || '').replace(/[^a-zA-Z0-9-]/g, '');
      if (!nodeid || !resultadoId) throw new Error('Faltan datos para leer el resultado');

      const resultadoPath = `${REMOTE_TEMP_DIR}\\sgl-res-${resultadoId}.txt`;
      const salida = await runCommandOnDevice(nodeid, `cmd /c type "${resultadoPath}"`, POLL_TIMEOUT_MS);

      if (equipoSinConexion(salida)) {
        sendJson(res, 200, { listo: false, salida: String(salida || '').trim(), error: 'EQUIPO_APAGADO' });
        return;
      }

      const codigo = parseExitCode(salida);
      if (codigo === null) {
        sendJson(res, 200, { listo: false, salida: String(salida || '').trim() });
        return;
      }

      // 3010 = instalado pero requiere reinicio: la instalación fue correcta.
      sendJson(res, 200, {
        listo: true,
        codigo,
        ok: codigo === 0 || codigo === 3010,
        salida: String(salida || '').trim(),
      });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  // HU-COM-08: consola remota. Ejecuta un comando en el equipo y devuelve
  // la salida del agente (equivalente a una terminal de administracion).
  if (url.pathname === '/terminal' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const nodeid = String(body.nodeid || '').trim();
      const comando = String(body.comando || '').trim();
      if (!nodeid) throw new Error('Falta el identificador del equipo (nodeid)');
      if (!comando) throw new Error('Falta el comando');
      if (comando.length > 2000) throw new Error('El comando es demasiado largo');

      const salida = await runCommandOnDevice(nodeid, comando);
      sendJson(res, 200, { ok: !equipoSinConexion(salida), salida: String(salida || '').trim() });
    } catch (err) {
      console.error('[mesh-bridge]', err.message);
      sendJson(res, 502, { error: err.message });
    }
    return;
  }

  sendJson(res, 404, { error: 'Ruta no encontrada' });
});

server.listen(PORT, HOST, () => {
  console.log(`[mesh-bridge] escuchando en http://${HOST}:${PORT}`);
});
