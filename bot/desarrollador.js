// El interruptor del modo desarrollador y las claves de las IAs que usan los flujos.
//
// El modo se enciende SOLO desde Termux (boticaria desarrollador on): es un archivo en la carpeta de
// datos que el panel no tiene forma de crear. Así, aunque alguien consiga el enlace del panel, no puede
// prender los bloques que corren comandos en el celu, usan bases de datos o bajan archivos.
//
// Las claves de las IAs (Gemini, Grok, NVIDIA, OpenRouter...) van en claves-ia.json, aparte de
// config.json: nunca viajan en los flujos, ni en las copias de seguridad, ni vuelven al panel
// (el panel solo sabe si cada una está cargada o no).
import fs from 'node:fs'
import path from 'node:path'
import { PROVEEDORES_IA } from './flujos-tipos.js'

const ARCHIVO_MODO = 'modo-desarrollador'
const ARCHIVO_CLAVES = 'claves-ia.json'
const MAX_CLAVE = 500

/** ¿Está encendido? (mira el archivo en la carpeta de datos) */
export function estaEncendido(dir = '.') {
  try {
    return fs.statSync(path.join(dir, ARCHIVO_MODO)).isFile()
  } catch {
    return false
  }
}

/** Igual que estaEncendido pero mira el disco como mucho cada «cadaMs» (para usar con cada mensaje). */
export function crearInterruptor(dir = '.', cadaMs = 2000) {
  let valor = false
  let visto = 0
  return () => {
    const ahora = Date.now()
    if (ahora - visto >= cadaMs) {
      valor = estaEncendido(dir)
      visto = ahora
    }
    return valor
  }
}

export function encender(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(dir, ARCHIVO_MODO), `${JSON.stringify({ encendido: new Date().toISOString() })}\n`, { mode: 0o600 })
}

export function apagar(dir) {
  fs.rmSync(path.join(dir, ARCHIVO_MODO), { force: true })
}

function leerClaves(dir) {
  let crudo
  try {
    crudo = JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_CLAVES), 'utf8'))
  } catch {
    return {}
  }
  const claves = {}
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return claves
  for (const proveedor of Object.keys(PROVEEDORES_IA)) {
    const v = Object.hasOwn(crudo, proveedor) ? crudo[proveedor] : ''
    if (typeof v === 'string' && v) claves[proveedor] = v
  }
  return claves
}

/** La clave de una IA ('' si no está). Solo la usa el bot para llamar a la IA: nunca va al panel. */
export function claveDe(dir, proveedor) {
  return leerClaves(dir)[proveedor] || ''
}

/** Qué claves están cargadas: { gemini: true, grok: false, ... } (sin las claves). */
export function estadoClaves(dir) {
  const claves = leerClaves(dir)
  return Object.fromEntries(Object.keys(PROVEEDORES_IA).map((p) => [p, Boolean(claves[p])]))
}

/** Guarda (o borra, con clave vacía) la clave de una IA. Devuelve el estado nuevo. */
export function guardarClave(dir, proveedor, clave) {
  if (typeof proveedor !== 'string' || !Object.hasOwn(PROVEEDORES_IA, proveedor)) throw new Error('Esa IA no se conoce.')
  const limpia = String(clave ?? '').trim()
  if (limpia.length > MAX_CLAVE || /[\s\u0000-\u001F\u007F]/.test(limpia)) throw new Error('La clave no parece válida (no lleva espacios ni saltos de renglón).')
  const claves = leerClaves(dir)
  if (limpia) claves[proveedor] = limpia
  else delete claves[proveedor]
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const archivo = path.join(dir, ARCHIVO_CLAVES)
  const tmp = `${archivo}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(claves, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmp, archivo)
  try {
    fs.chmodSync(archivo, 0o600)
  } catch {}
  return estadoClaves(dir)
}
