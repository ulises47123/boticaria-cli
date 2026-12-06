// Cliente del guardián (API local por HTTP) y ayudas para arrancar procesos de la boticaria.
// Lo usa el menú (boticaria.mjs) y los subcomandos. Nunca imprime la clave.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const RAIZ = process.env.BOTICARIA_RAIZ || path.resolve(AQUI, '..')
export const DATOS = process.env.BOTICARIA_DATOS || path.join(os.homedir(), '.laboticaria')
export const PUERTO = Number(process.env.BOTICARIA_PUERTO || 8766)
export const PUERTO_WEB = Number(process.env.BOTICARIA_WEB_PUERTO || 8780)
export const ARCHIVO_CLAVE = path.join(DATOS, 'clave')
export const ARCHIVO_LOG = path.join(DATOS, 'guardian.log')
export const ARCHIVO_VINCULO = path.join(DATOS, 'vinculado.json')
export const ARCHIVO_SALIDA = path.join(DATOS, 'salida.log')
export const ARCHIVO_WEB = path.join(DATOS, 'web.json')
export const ARCHIVO_WEB_LOG = path.join(DATOS, 'web.log')

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

/** Error con código corto (apagado, falta_instalar, clave, ...) y mensaje para el usuario. */
export class ErrorCliente extends Error {
  constructor(mensaje, { codigo = 'error', http = 0 } = {}) {
    super(mensaje)
    this.name = 'ErrorCliente'
    this.codigo = codigo
    this.http = http
  }
}

/** La clave del guardián (una línea) o null si todavía no se instaló. */
export function leerClave() {
  try {
    return fs.readFileSync(ARCHIVO_CLAVE, 'utf8').trim() || null
  } catch {
    return null
  }
}

/** Pedido HTTP al guardián. Rechaza con ErrorCliente (el mensaje ya es para mostrar). */
export function pedir(metodo, ruta, cuerpo = null, { ms = 8000 } = {}) {
  const clave = leerClave()
  if (!clave) {
    return Promise.reject(new ErrorCliente('Falta instalar la boticaria. Corré instalar primero.', { codigo: 'falta_instalar' }))
  }
  return new Promise((resolver, rechazar) => {
    const datos = cuerpo === null ? null : JSON.stringify(cuerpo)
    const cabeceras = { 'x-clave': clave, Accept: 'application/json' }
    if (datos !== null) {
      cabeceras['Content-Type'] = 'application/json'
      cabeceras['Content-Length'] = Buffer.byteLength(datos)
    }
    const pedido = http.request({ host: '127.0.0.1', port: PUERTO, method: metodo, path: ruta, headers: cabeceras, timeout: ms }, (respuesta) => {
      let texto = ''
      respuesta.setEncoding('utf8')
      respuesta.on('data', (trozo) => {
        texto += trozo
      })
      respuesta.on('end', () => {
        let body = {}
        try {
          body = texto ? JSON.parse(texto) : {}
        } catch {}
        if (respuesta.statusCode >= 400) {
          return rechazar(new ErrorCliente(body.mensaje || 'El guardián no pudo hacerlo.', { codigo: body.error || 'error', http: respuesta.statusCode }))
        }
        resolver(body)
      })
    })
    pedido.on('timeout', () => pedido.destroy(new ErrorCliente('El guardián tardó demasiado en contestar.', { codigo: 'tiempo' })))
    pedido.on('error', (e) => {
      if (e instanceof ErrorCliente) return rechazar(e)
      if (e.code === 'ECONNREFUSED') return rechazar(new ErrorCliente('El bot está apagado.', { codigo: 'apagado' }))
      rechazar(new ErrorCliente('No se pudo hablar con el guardián.', { codigo: 'red' }))
    })
    if (datos !== null) pedido.write(datos)
    pedido.end()
  })
}

/** Estado del guardián, o null si no está andando. */
export async function estadoGuardian() {
  try {
    return await pedir('GET', '/estado', null, { ms: 2000 })
  } catch (e) {
    if (e.codigo === 'apagado') return null
    throw e
  }
}

/** Número vinculado guardado en disco (sirve aunque el guardián esté apagado). */
export function numeroVinculado() {
  try {
    return JSON.parse(fs.readFileSync(ARCHIVO_VINCULO, 'utf8')).numero || null
  } catch {
    return null
  }
}

/** Arranca un proceso desvinculado de esta terminal; la salida va al archivo indicado. */
function arrancarEnSegundoPlano(args, { cmd = 'bash', archivoSalida = ARCHIVO_SALIDA } = {}) {
  fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 })
  const salida = fs.openSync(archivoSalida, 'a', 0o600)
  const hijo = spawn(cmd, args, { cwd: RAIZ, detached: true, stdio: ['ignore', salida, salida] })
  hijo.on('error', () => {})
  hijo.unref()
  fs.closeSync(salida)
}

/** Enciende el guardián con iniciar.sh (en modo solo panel si se pide). */
export function encenderGuardian({ soloPanel = false } = {}) {
  const args = [path.join(RAIZ, 'iniciar.sh')]
  if (soloPanel) args.push('--solo-panel')
  arrancarEnSegundoPlano(args)
}

/** Espera hasta ~20 s a que el guardián conteste. Devuelve su estado o null. */
export async function esperarGuardian(ms = 20000) {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    const estado = await estadoGuardian().catch(() => null)
    if (estado) return estado
    await dormir(500)
  }
  return null
}

/** Si el guardián no anda, lo enciende y espera. Devuelve su estado o null si no arrancó. */
export async function asegurarGuardian({ soloPanel = false } = {}) {
  const actual = await estadoGuardian()
  if (actual) return actual
  encenderGuardian({ soloPanel })
  return esperarGuardian()
}

/** Datos del panel web (DATOS/web.json), o null. */
export function leerWeb() {
  try {
    return JSON.parse(fs.readFileSync(ARCHIVO_WEB, 'utf8'))
  } catch {
    return null
  }
}

/** true si el panel web contesta en /salud. */
export function webActivo() {
  return new Promise((resolver) => {
    const pedido = http.get({ host: '127.0.0.1', port: PUERTO_WEB, path: '/salud', timeout: 1500 }, (respuesta) => {
      let texto = ''
      respuesta.setEncoding('utf8')
      respuesta.on('data', (t) => {
        texto += t
      })
      respuesta.on('end', () => {
        try {
          resolver(JSON.parse(texto).ok === true)
        } catch {
          resolver(false)
        }
      })
    })
    pedido.on('timeout', () => pedido.destroy())
    pedido.on('error', () => resolver(false))
  })
}

/** Arranca el panel web (web/servidor.mjs). Devuelve los datos de web.json o null si no arrancó. */
export async function encenderWeb({ red = false } = {}) {
  const args = [path.join(RAIZ, 'web', 'servidor.mjs')]
  if (red) args.push('--red')
  arrancarEnSegundoPlano(args, { cmd: process.execPath, archivoSalida: ARCHIVO_WEB_LOG })
  const fin = Date.now() + 10000
  while (Date.now() < fin) {
    if (await webActivo()) return leerWeb()
    await dormir(400)
  }
  return null
}

/** Para el panel web matando el pid de web.json. */
export async function apagarWeb() {
  const info = leerWeb()
  if (info?.pid) {
    try {
      process.kill(info.pid)
    } catch {}
  }
  for (let i = 0; i < 20 && (await webActivo()); i++) await dormir(250)
  return !(await webActivo())
}

/** Número para mostrar sin entero: +54 9 11 ••••-5678. */
export function enmascarar(numero) {
  const d = String(numero || '').replace(/\D/g, '')
  if (!d) return ''
  if (d.length < 10) return `••••${d.slice(-4)}`
  return `+${d.slice(0, 2)} ${d.slice(2, 3)} ${d.slice(3, 5)} ••••-${d.slice(-4)}`
}

/** Últimas n líneas del registro del guardián (vacío si no hay). */
export function ultimasLineas(n = 40) {
  try {
    const lineas = fs.readFileSync(ARCHIVO_LOG, 'utf8').split(/\r?\n/)
    while (lineas.length && lineas[lineas.length - 1].trim() === '') lineas.pop()
    return lineas.slice(-n)
  } catch {
    return []
  }
}
