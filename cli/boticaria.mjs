#!/usr/bin/env node
// boticaria: menú de la terminal para el bot de WhatsApp (Termux) y subcomandos para scripts.
// Sin argumentos abre el menú. Con un subcomando imprime texto plano y sale con código 0 o 1.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { spawn, spawnSync } from 'node:child_process'
import pc from 'picocolors'
import * as p from '@clack/prompts'
import {
  RAIZ,
  DATOS,
  ARCHIVO_WEB_LOG,
  ErrorCliente,
  leerClave,
  pedir,
  estadoGuardian,
  numeroVinculado,
  asegurarGuardian,
  leerWeb,
  webActivo,
  encenderWeb,
  apagarWeb,
  enmascarar,
  ultimasLineas,
  dormir,
} from './cliente.mjs'
import { estaEncendido, encender, apagar, estadoClaves, guardarClave } from '../bot/desarrollador.js'
import { PROVEEDORES_IA } from '../bot/flujos-tipos.js'


// ---------- textos y estado ----------

const AYUDA = `la boticaria: el bot de WhatsApp desde Termux.

Uso:
  boticaria                  abre el menú
  boticaria estado           muestra si el bot está encendido y vinculado
  boticaria encender         enciende el bot
  boticaria apagar           apaga el bot
  boticaria vincular <num>   vincula WhatsApp (número con código de país, sin +)
  boticaria panel [--red]    arranca el panel web y muestra el link
                             (--red: también se puede abrir desde la PC, misma Wi-Fi)
  boticaria registro         muestra las últimas líneas del registro
  boticaria musica <busca>   busca en YouTube y escucha (ytfzf)
  boticaria archivos         explora los archivos (ranger)
  boticaria actualizar       actualiza la boticaria
  boticaria bateria          que no se apague: batería y segundo plano (solo Termux)
                             (alias: segundo-plano)
  boticaria desarrollador    menú del modo desarrollador (flujos con nodos)
  boticaria desarrollador on|off|estado|claves|abrir
                             on: lo enciende · off: lo apaga · estado: cómo está
                             claves: claves de las IAs · abrir: abre el editor
                             (el modo solo se enciende desde Termux, con «on»)
  boticaria ayuda            muestra esta ayuda`

const NOMBRE_ESTADO = {
  apagado: 'apagado',
  sin_vincular: 'sin vincular',
  pidiendo_codigo: 'pidiendo código',
  esperando_codigo: 'esperando el código',
  conectando: 'conectando',
  conectado: 'conectado',
  reconectando: 'reconectando',
}

const COLOR_ESTADO = {
  conectado: (t) => pc.green(t),
  conectando: (t) => pc.cyan(t),
  pidiendo_codigo: (t) => pc.cyan(t),
  esperando_codigo: (t) => pc.yellow(t),
  reconectando: (t) => pc.yellow(t),
  sin_vincular: (t) => pc.red(t),
  apagado: (t) => pc.dim(t),
}


const CONTENIDO_BOOT = [
  '#!/data/data/com.termux/files/usr/bin/bash',
  'termux-wake-lock',
  `bash '${path.join(RAIZ, 'iniciar.sh')}' >> '${path.join(DATOS, 'salida.log')}' 2>&1`,
  '',
].join('\n')

const mensajeDe = (err) => (err instanceof ErrorCliente ? err.message : 'Pasó algo raro. Mirá "Estado y registro".')

const nombreEstado = (e) => (COLOR_ESTADO[e.estado] || ((t) => t))(NOMBRE_ESTADO[e.estado] || e.estado || 'apagado')

/** Estado para mostrar: mira el guardián y, si no anda, el número guardado en disco. */
async function estadoActual() {
  if (!leerClave()) return { falta: true, activo: false, estado: 'apagado', numero: null }
  try {
    const e = await estadoGuardian()
    if (e) return { ...e, activo: true, numero: e.numero || numeroVinculado() }
    return { activo: false, estado: 'apagado', numero: numeroVinculado() }
  } catch (err) {
    return { activo: false, estado: 'apagado', numero: numeroVinculado(), aviso: mensajeDe(err) }
  }
}

/** Una línea de estado corta (cabe en un celular). */
function lineaEstado(e) {
  if (e.falta) return pc.red('Falta instalar. Corré instalar primero.')
  if (e.aviso) return pc.red(e.aviso.slice(0, 40))
  const extra = e.soloPanel ? pc.dim(' (solo panel)') : ''
  return `Estado: ${nombreEstado(e)}${extra}`
}

const leerVersion = () => {
  try {
    return fs.readFileSync(path.join(RAIZ, 'VERSION'), 'utf8').trim()
  } catch {
    return ''
  }
}

// ---------- tu nombre (para el saludo del menú y la bienvenida de Termux) ----------

const ARCHIVO_NOMBRE = path.join(DATOS, 'nombre')
// Si la persona prefirió no poner nombre: no se vuelve a preguntar y Termux arranca sin cartel ni saludo.
const ARCHIVO_SIN_NOMBRE = path.join(DATOS, 'sin-nombre')

function leerNombre() {
  try {
    return fs.readFileSync(ARCHIVO_NOMBRE, 'utf8').trim().slice(0, 24)
  } catch {
    return ''
  }
}

function validarNombre(v) {
  const t = String(v ?? '').trim()
  if (!t) return // vacío = saltar
  if (t.length > 24) return 'Hasta 24 letras.'
  if (/[\u0000-\u001f\u007f`$\\"']/.test(t)) return 'Usá letras, números, espacios o emojis.'
}

/** Saltar el nombre: Termux arranca sin cartel ni saludo, y no se vuelve a preguntar. */
function saltarNombre() {
  fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 })
  fs.rmSync(ARCHIVO_NOMBRE, { force: true })
  fs.rmSync(ARCHIVO_BANNER, { force: true })
  fs.writeFileSync(ARCHIVO_SIN_NOMBRE, '', { mode: 0o600 })
}

/** Pregunta el nombre o alias y lo guarda. Vacío = saltar. Devuelve el nombre, '' si se saltó, o null si se canceló. */
async function pedirNombre(actual = '') {
  const v = await p.text({
    message: '¿Cómo te llamás? (o el alias que quieras)',
    placeholder: 'dejalo vacío y tocá Enter para saltar',
    initialValue: actual,
    validate: validarNombre,
  })
  if (p.isCancel(v)) return null
  const nombre = String(v).trim()
  if (!nombre) {
    saltarNombre()
    p.log.info('Listo, sin nombre: Termux arranca sin cartel ni saludo. Si después querés, está en el menú → Tu nombre.')
    return ''
  }
  fs.mkdirSync(DATOS, { recursive: true, mode: 0o700 })
  fs.rmSync(ARCHIVO_SIN_NOMBRE, { force: true })
  fs.writeFileSync(ARCHIVO_NOMBRE, `${nombre}\n`, { mode: 0o600 })
  const banner = armarBanner(nombre)
  if (banner) console.log(pc.green(banner))
  p.log.success(`¡Hola, ${nombre}! Cada vez que abras Termux te voy a saludar.`)
  return nombre
}

// ---------- banner de bienvenida (el nombre en letras grandes, con figlet) ----------

const ARCHIVO_BANNER = path.join(DATOS, 'banner.txt')
// de la más linda a la más angosta: se usa la primera que entra en el celular
const FUENTES_BANNER = ['slant', 'standard', 'small', 'smslant', 'mini']
const ANCHO_BANNER = 44

/** Arma $DATOS/banner.txt con el nombre en letras grandes. Devuelve el texto, o '' si no hay figlet. */
function armarBanner(nombre) {
  // figlet no sabe de acentos ni emojis: para el dibujo se usan letras simples
  const simple = nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
  let texto = ''
  if (simple) {
    for (const fuente of FUENTES_BANNER) {
      const r = spawnSync('figlet', ['-f', fuente, '-w', '200', simple], { encoding: 'utf8' })
      if (r.error || r.status !== 0) {
        if (r.error?.code === 'ENOENT') break // no está figlet
        continue
      }
      const lineas = r.stdout.replace(/\s+$/, '').split('\n').map((l) => l.replace(/\s+$/, ''))
      if (Math.max(...lineas.map((l) => l.length)) <= ANCHO_BANNER) {
        texto = lineas.join('\n')
        break
      }
    }
  }
  try {
    if (texto) fs.writeFileSync(ARCHIVO_BANNER, `${texto}\n`, { mode: 0o600 })
    else fs.rmSync(ARCHIVO_BANNER, { force: true })
  } catch {}
  return texto
}

/** Si hay nombre pero falta el banner (por ejemplo, figlet se instaló después), lo arma. */
function asegurarBanner() {
  const nombre = leerNombre()
  if (nombre && !fs.existsSync(ARCHIVO_BANNER)) armarBanner(nombre)
}

/**
 * Devuelve la terminal a su estado normal. Si un programa de pantalla completa se cerró mal,
 * puede dejar el eco apagado (no se ve lo que escribís hasta Enter). Solo aplica a Termux/Linux.
 */
function restaurarTerminal() {
  if (process.platform === 'win32' || !process.stdin.isTTY) return
  try {
    process.stdin.setRawMode?.(false)
  } catch {}
  try {
    spawnSync('stty', ['sane'], { stdio: 'inherit' })
  } catch {}
}

/** Limpia la pantalla solo si es una terminal de verdad. */
function limpiarPantalla() {
  if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[3J\x1b[H')
}

/** Encabezado compacto de 6 líneas, de no más de 46 columnas. */
function dibujarEncabezado(e) {
  const version = leerVersion()
  // cli-<commit>-<fecha>: alcanza con el commit para saber qué versión es
  const corta = version.replace(/^cli-([0-9a-f]{7})-\d{8}$/, '$1')
  const titulo = ` la boticaria${corta ? ` · ${corta}` : ''} `.slice(0, 40)
  const ancho = Math.max(titulo.length, 24)
  console.log(pc.green(`╭${'─'.repeat(ancho)}╮`))
  console.log(pc.green('│') + pc.bold(pc.green(titulo.padEnd(ancho))) + pc.green('│'))
  console.log(pc.green(`╰${'─'.repeat(ancho)}╯`))
  const nombre = leerNombre()
  if (nombre) console.log(`  Hola, ${pc.bold(pc.green(nombre))}`)
  console.log(`  ${lineaEstado(e)}`)
  console.log(e.numero ? `  Número: ${pc.dim(enmascarar(e.numero))}` : '')
  console.log('')
}

/** Espera Enter (o Ctrl+C) para que el resultado de una acción no se borre de inmediato. */
function pausa() {
  if (!process.stdout.isTTY) return Promise.resolve()
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    rl.on('SIGINT', () => {
      rl.close()
      resolver()
    })
    rl.question(pc.dim('\nEnter para volver al menú...'), () => {
      rl.close()
      resolver()
    })
  })
}

const falta = () => {
  console.log('Falta instalar la boticaria. Corré instalar primero.')
  return 1
}

// ---------- vinculación (compartida por el menú y el subcomando) ----------

const normalizarNumero = (v) => String(v ?? '').replace(/[\s+\-]/g, '')

function validarNumero(valor) {
  if (!/^\d{8,15}$/.test(normalizarNumero(valor))) {
    return 'Tiene que tener entre 8 y 15 números, con código de país. Ejemplo: 5493881234567'
  }
}

function textoEspera(st) {
  if (st.estado === 'esperando_codigo') return `Esperando que escribas el código en WhatsApp... te quedan ${st.segundos} s`
  if (st.estado === 'conectando' || st.estado === 'reconectando') return 'Conectando con WhatsApp...'
  return 'Pidiendo el código a WhatsApp...'
}

/**
 * Sigue la vinculación hasta conectado, error o vencimiento. Llama alCodigo una vez por código
 * y alTick cada segundo. Si cancelado() da true, pide /cancelar. Devuelve {ok|cancelado|vencido|error}.
 */
async function seguirVinculacion({ cancelado, alCodigo, alTick }) {
  let codigoVisto = null
  for (;;) {
    if (cancelado()) {
      await pedir('POST', '/cancelar').catch(() => {})
      return { cancelado: true }
    }
    let st
    try {
      st = await estadoGuardian()
    } catch (err) {
      return { error: mensajeDe(err) }
    }
    if (!st) return { error: 'Se cortó la conexión con el guardián.' }
    if (st.estado === 'conectado') return { ok: true }
    if (st.error && (st.estado === 'sin_vincular' || st.estado === 'apagado')) return { error: st.error }
    if (st.estado === 'esperando_codigo' && st.codigo) {
      if (st.codigo !== codigoVisto) {
        codigoVisto = st.codigo
        alCodigo(st)
      }
      if (st.segundos <= 0) {
        await pedir('POST', '/cancelar').catch(() => {})
        return { vencido: true }
      }
    }
    alTick(st)
    await dormir(1000)
  }
}

// ---------- menú interactivo ----------

async function menuPrincipal() {
  await arranqueInicial()
  for (;;) {
    limpiarPantalla()
    const e = await estadoActual()
    dibujarEncabezado(e)
    const eleccion = await p.select({ message: '¿Qué querés hacer?', options: opcionesMenu(e) })
    if (p.isCancel(eleccion) || eleccion === 'salir') break
    if ((await correrAccion(eleccion, e)) === 'reabrir') {
      // el código de este proceso es el viejo: se abre el menú de nuevo con el actualizado
      await dormir(1500)
      const r = spawnSync(process.execPath, [process.argv[1]], { stdio: 'inherit' })
      process.exit(r.status ?? 0)
    }
    await pausa()
  }
  limpiarPantalla()
  p.outro('Chau. Para volver al menú, escribí: boticaria')
}

/**
 * Al abrir: si el bot está vinculado y apagado, lo enciende solo (modo normal).
 * Si todavía no hay WhatsApp vinculado, arranca el asistente de vinculación.
 */
async function arranqueInicial() {
  let e = await estadoActual()
  if (e.falta) return
  asegurarBanner()
  let presentado = false
  if (!leerNombre() && !fs.existsSync(ARCHIVO_SIN_NOMBRE)) {
    presentado = true
    limpiarPantalla()
    p.intro(pc.bold(pc.green(' la boticaria ')))
    p.log.message('¡Bienvenido! Antes de empezar, contame quién sos.')
    await pedirNombre()
  }
  const haySesion = fs.existsSync(path.join(DATOS, 'sesion'))
  if (!e.activo && (e.numero || haySesion)) {
    limpiarPantalla()
    const s = p.spinner()
    s.start('Encendiendo el bot...')
    const st = await asegurarGuardian({ soloPanel: false }).catch(() => null)
    if (st) s.stop(`Bot encendido: ${nombreEstado(st)}.`)
    else s.error('El guardián no arrancó. Mirá "Estado y registro".')
    e = await estadoActual()
  }
  if (!e.numero) await asistenteInicial(presentado)
}

/** Primera vez: vincular WhatsApp antes del menú. Ctrl+C lo saltea. */
async function asistenteInicial(yaPresentado = false) {
  if (!yaPresentado) {
    limpiarPantalla()
    p.intro(pc.bold(pc.green(' la boticaria ')))
  }
  p.log.message('Primero vinculemos tu WhatsApp. Si no querés ahora, apretá Ctrl+C.')
  await flujoVincular()
  p.outro('Seguimos en el menú. Podés vincular después desde ahí.')
}

function opcionesMenu(e) {
  const encendido = e.activo && e.estado !== 'apagado'
  return [
    { value: 'bot', label: encendido ? 'Apagar el bot' : 'Encender el bot', hint: encendido ? 'corta WhatsApp' : 'arranca el guardián' },
    { value: 'vincular', label: 'Vincular WhatsApp', hint: 'con el código de 8 letras' },
    { value: 'panel', label: 'Panel de control (web)', hint: 'para cambiar cosas desde el navegador' },
    { value: 'mica', label: 'Mica (IA)', hint: 'clave de Groq' },
    { value: 'estado', label: 'Estado y registro' },
    { value: 'bateria', label: 'Que no se apague', hint: 'batería, segundo plano y arranque automático' },
    { value: 'musica', label: 'Música de YouTube', hint: 'buscar y escuchar (ytfzf)' },
    { value: 'archivos', label: 'Archivos', hint: 'explorar el celular (ranger)' },
    { value: 'nombre', label: 'Tu nombre', hint: 'el saludo de Termux' },
    { value: 'actualizar', label: 'Actualizar' },
    { value: 'desarrollador', label: 'Modo desarrollador', hint: estaEncendido(DATOS) ? 'encendido · flujos con nodos' : 'apagado' },
    { value: 'salir', label: 'Salir' },
  ]
}

const NECESITAN_INSTALACION = new Set(['bot', 'vincular', 'panel', 'mica', 'estado'])

const ACCIONES = {
  bot: (e) => (e.activo && e.estado !== 'apagado' ? apagarBot() : encenderBot(e)),
  vincular: () => flujoVincular(),
  panel: () => flujoPanel(),
  mica: () => flujoMica(),
  estado: () => flujoEstado(),
  proteger: () => flujoBateria(),
  musica: () => flujoMusica(),
  archivos: () => abrirPrograma('ranger', []),
  nombre: () => pedirNombre(leerNombre()),
  actualizar: () => flujoActualizar(),
  bateria: () => flujoBateria(),
  desarrollador: () => flujoDesarrollador(),
}

/** Corre una opción del menú. Los errores se muestran y se vuelve al menú. */
async function correrAccion(accion, e) {
  if (e.falta && NECESITAN_INSTALACION.has(accion)) {
    p.log.warn('Falta instalar la boticaria. Corré instalar primero.')
    return
  }
  try {
    return await ACCIONES[accion](e)
  } catch (err) {
    p.log.error(mensajeDe(err))
  }
  // (la pausa la hace el menú para que los resultados se vean)
}

/** Abre un programa de pantalla completa (ranger, ytfzf) y vuelve al menú cuando se cierra. */
function abrirPrograma(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' })
  restaurarTerminal()
  if (r.error?.code === 'ENOENT') {
    p.log.warn(`Falta ${cmd}. Escribí  instalar  para ponerlo.`)
    return
  }
  limpiarPantalla()
}

async function flujoMusica() {
  const busqueda = await p.text({
    message: '¿Qué querés escuchar?',
    placeholder: 'tini cupido',
    validate: (v) => (String(v ?? '').trim() ? undefined : 'Escribí algo para buscar.'),
  })
  if (p.isCancel(busqueda)) return
  p.log.info('Elegí con las flechas y Enter. Espacio pausa, 9/0 volumen, q pasa a la siguiente. Esc vuelve.')
  await dormir(1200)
  abrirPrograma('ytfzf', [String(busqueda).trim()])
}

async function apagarBot() {
  const ok = await p.confirm({ message: '¿Apagamos el bot? WhatsApp deja de responder hasta que lo vuelvas a encender.', initialValue: false })
  if (p.isCancel(ok) || !ok) return
  const s = p.spinner()
  s.start('Apagando el bot...')
  try {
    await pedir('POST', '/apagar')
    s.stop('El bot quedó apagado.')
  } catch (err) {
    s.error(mensajeDe(err))
  }
}

async function encenderBot(e) {
  const s = p.spinner()
  s.start('Encendiendo el bot...')
  let estado
  try {
    estado = e.activo ? await pedir('POST', '/encender') : await asegurarGuardian({ soloPanel: false })
  } catch (err) {
    s.error(mensajeDe(err))
    return
  }
  if (!estado) {
    s.error('El guardián no arrancó. Mirá "Estado y registro" para ver por qué.')
    return
  }
  if (estado.estado === 'sin_vincular') {
    s.stop('El bot está encendido, pero WhatsApp no está vinculado.')
    const ok = await p.confirm({ message: '¿Vinculamos WhatsApp ahora?', initialValue: true })
    if (!p.isCancel(ok) && ok) await flujoVincular()
    return
  }
  s.stop(`Bot encendido: ${nombreEstado(estado)}.`)
  avisarBateria()
}

/** Una sola vez: al encender el bot en Termux, avisa dónde está «Que no se apague». */
function avisarBateria() {
  if (!String(process.env.PREFIX || '').includes('com.termux')) return
  const marca = path.join(DATOS, 'aviso-bateria')
  if (fs.existsSync(marca)) return
  p.note('Para que el bot no se corte con Termux minimizado, entrá una vez a: menú → Que no se apague.', 'Importante')
  try {
    fs.writeFileSync(marca, '')
  } catch {}
}

function mostrarCodigo(codigo) {
  const bonito = codigo.length === 8 ? `${codigo.slice(0, 4)}-${codigo.slice(4)}` : codigo
  p.note(
    [
      '',
      `   ${bonito}`,
      '',
      'Pasos en el teléfono:',
      '1. WhatsApp → Dispositivos vinculados',
      '2. Vincular un dispositivo',
      '3. Vincular con número de teléfono',
      '4. Escribí el código de arriba',
    ].join('\n'),
    'Código de vinculación'
  )
}

async function flujoVincular() {
  const e = await estadoActual()
  if (e.numero) {
    p.log.info(`Ya está vinculado al ${enmascarar(e.numero)}.`)
    const cerrar = await p.confirm({ message: '¿Cerramos la sesión de WhatsApp? Después hay que volver a vincular.', initialValue: false })
    if (!p.isCancel(cerrar) && cerrar) await cerrarSesion()
    return
  }
  const numero = await p.text({
    message: 'Escribí el número de WhatsApp, con código de país y sin el +',
    placeholder: '5493881234567',
    validate: validarNumero,
  })
  if (p.isCancel(numero)) return

  const ui = { s: p.spinner() }
  ui.s.start('Preparando el guardián...')
  try {
    if (!(await asegurarGuardian({ soloPanel: true }))) {
      ui.s.error('El guardián no arrancó. Mirá "Estado y registro".')
      return
    }
    await pedir('POST', '/vincular', { numero: normalizarNumero(numero) })
  } catch (err) {
    ui.s.error(mensajeDe(err))
    return
  }

  const r = await seguirVinculacion({
    cancelado: () => ui.s.isCancelled,
    alCodigo: (st) => {
      ui.s.stop('Código generado.')
      mostrarCodigo(st.codigo)
      ui.s = p.spinner()
      ui.s.start(textoEspera(st))
    },
    alTick: (st) => ui.s.message(textoEspera(st)),
  })

  if (r.ok) return ui.s.stop('¡Listo! WhatsApp quedó vinculado.')
  if (r.cancelado) {
    if (!ui.s.isCancelled) ui.s.stop('Cancelado. No se vinculó nada.')
    return
  }
  ui.s.error(r.vencido ? 'Se venció el código.' : r.error || 'No se pudo vincular.')
  const reintentar = await p.confirm({ message: '¿Probamos de nuevo?', initialValue: true })
  if (!p.isCancel(reintentar) && reintentar) return flujoVincular()
}

async function cerrarSesion() {
  const s = p.spinner()
  s.start('Cerrando la sesión de WhatsApp...')
  try {
    await asegurarGuardian({ soloPanel: true })
    await pedir('POST', '/cerrar-sesion')
    s.stop('Sesión cerrada. WhatsApp quedó sin vincular.')
  } catch (err) {
    s.error(mensajeDe(err))
  }
}

function mostrarPanel(info, red) {
  const lineas = [pc.bold(info?.url || '(sin dirección)')]
  if (red && info?.urlsRed?.length) {
    lineas.push('', 'Desde la PC (misma Wi-Fi):')
    for (const u of info.urlsRed) lineas.push(pc.bold(u))
  }
  lineas.push('')
  if (red) lineas.push('La dirección de la PC solo anda conectada a la misma Wi-Fi.')
  lineas.push(pc.yellow('El link tiene una llave privada: no lo compartas.'))
  p.note(lineas.join('\n'), 'Panel de control')
}

/** Intenta abrir el link en el navegador (solo existe en Termux). Si no está, no pasa nada. */
function abrirEnNavegador(url) {
  try {
    const hijo = spawn('termux-open-url', [url], { stdio: 'ignore', detached: true })
    hijo.on('error', () => {})
    hijo.unref()
  } catch {}
}

async function flujoPanel() {
  if (await webActivo()) {
    const info = leerWeb()
    mostrarPanel(info, Boolean(info?.urlsRed?.length))
    const accion = await p.select({
      message: 'El panel ya está andando. ¿Qué hacemos?',
      options: [
        { value: 'dejar', label: 'Dejarlo andando' },
        { value: 'parar', label: 'Pararlo', hint: 'corta el acceso web' },
      ],
    })
    if (p.isCancel(accion) || accion === 'dejar') return
    const s = p.spinner()
    s.start('Parando el panel...')
    if (await apagarWeb()) s.stop('El panel quedó parado.')
    else s.error('No pude parar el panel. Revisá los procesos de Termux.')
    return
  }

  const modo = await p.select({
    message: '¿Desde dónde querés abrir el panel?',
    options: [
      { value: 'local', label: 'Solo en este celular', hint: 'más seguro' },
      { value: 'red', label: 'También desde la PC (misma Wi-Fi)' },
    ],
  })
  if (p.isCancel(modo)) return
  const red = modo === 'red'

  const s = p.spinner()
  s.start('Arrancando el panel...')
  if (!(await asegurarGuardian({ soloPanel: true }))) {
    s.error('El guardián no arrancó. Mirá "Estado y registro".')
    return
  }
  const info = await encenderWeb({ red })
  if (!info?.url) {
    s.error(`El panel no arrancó. Mirá ${ARCHIVO_WEB_LOG}`)
    return
  }
  s.stop('Panel listo.')
  mostrarPanel(info, red)
  abrirEnNavegador(info.url)
}

// ---------- modo desarrollador: el editor de flujos (panel/flujos.html) ----------

const aEditorDeFlujos = (url) => String(url || '').replace('/#t=', '/flujos.html#t=')

/** Deja andando el guardián y el panel web, y devuelve sus datos (o null). */
async function panelParaFlujos() {
  if (!(await asegurarGuardian({ soloPanel: true }))) return { error: 'El guardián no arrancó. Mirá "Estado y registro".' }
  const info = (await webActivo()) ? leerWeb() : await encenderWeb({ red: false })
  if (!info?.url) return { error: `El panel no arrancó. Mirá ${ARCHIVO_WEB_LOG}` }
  return info
}

/** Abre el editor de flujos: deja andando el panel y muestra las direcciones. */
async function flujoAbrirEditor() {
  if (!leerClave()) {
    p.log.warn('Falta instalar la boticaria. Corré instalar primero.')
    return
  }
  const s = p.spinner()
  s.start('Abriendo el editor de flujos...')
  const info = await panelParaFlujos()
  if (info.error) return s.error(info.error)
  s.stop('Editor listo.')
  const url = aEditorDeFlujos(info.url)
  const lineas = [pc.bold(url)]
  if (info.urlsRed?.length) {
    lineas.push('', 'Desde la PC (misma Wi-Fi), más cómodo para armar flujos grandes:')
    for (const u of info.urlsRed) lineas.push(pc.bold(aEditorDeFlujos(u)))
  }
  lineas.push('', pc.yellow('El link tiene una llave privada: no lo compartas.'))
  p.note(lineas.join('\n'), 'Editor de flujos')
  abrirEnNavegador(url)
}

async function flujoDesarrollador() {
  if (!estaEncendido(DATOS)) {
    p.note(
      [
        'Un editor visual de flujos estilo n8n: conectás bloques para que el bot haga cosas a tu medida — IAs como Gemini, Grok, NVIDIA u OpenRouter, bases de datos SQLite, bajar videos de enlaces, cerrar el grupo a una hora, comandos de Termux y más.',
        '',
        pc.yellow('Con el modo encendido, los flujos pueden correr comandos en este celu y bajar archivos. Cualquiera que tenga el enlace del panel podría programarlos: no lo compartas.'),
      ].join('\n'),
      'Modo desarrollador',
    )
    const quiere = await p.confirm({ message: '¿Encender el modo desarrollador?', initialValue: false })
    if (p.isCancel(quiere) || !quiere) return
    encender(DATOS)
    p.log.success('Modo desarrollador encendido.')
  }
  for (;;) {
    const op = await p.select({
      message: 'Modo desarrollador',
      options: [
        { value: 'abrir', label: 'Abrir el editor', hint: 'panel web de flujos' },
        { value: 'claves', label: 'Claves de IA', hint: 'Gemini, Grok, OpenRouter...' },
        { value: 'apagar', label: 'Apagar el modo desarrollador' },
        { value: 'volver', label: 'Volver' },
      ],
    })
    if (p.isCancel(op) || op === 'volver') return
    if (op === 'claves') await menuClaves()
    else if (op === 'abrir') await flujoAbrirEditor()
    else {
      const ok = await p.confirm({ message: '¿Apagamos el modo desarrollador?', initialValue: false })
      if (p.isCancel(ok) || !ok) continue
      apagar(DATOS)
      p.log.info('Apagado: el bot deja de correr flujos. Tus flujos quedan guardados.')
      return
    }
  }
}

/** Menú de las claves de cada IA. La clave nunca se muestra. */
async function menuClaves() {
  for (;;) {
    const cargadas = estadoClaves(DATOS)
    const op = await p.select({
      message: 'Claves de IA',
      options: [
        ...Object.entries(PROVEEDORES_IA).map(([id, prov]) => ({
          value: id,
          label: prov.nombre,
          hint: !prov.clave ? 'no necesita clave' : cargadas[id] ? 'cargada ✓' : 'sin cargar',
        })),
        { value: 'volver', label: 'Volver' },
      ],
    })
    if (p.isCancel(op) || op === 'volver') return
    await editarClave(op)
  }
}

async function editarClave(id) {
  const prov = PROVEEDORES_IA[id]
  if (!prov.clave) {
    p.note('Ollama corre en tu celu o tu PC y no necesita clave. En el bloque poné la dirección si no es http://127.0.0.1:11434/v1', prov.nombre)
    return
  }
  const lineas = []
  if (prov.donde) lineas.push(`Conseguila en https://${prov.donde}`)
  if (prov.modelo) lineas.push(`Modelo recomendado: ${prov.modelo}`)
  if (!prov.donde) lineas.push('La dirección y el modelo se ponen en el bloque.')
  p.note(lineas.join('\n'), prov.nombre)

  if (estadoClaves(DATOS)[id]) {
    const accion = await p.select({
      message: `${prov.nombre}: ¿qué hacemos?`,
      options: [
        { value: 'cambiar', label: 'Cambiarla' },
        { value: 'borrar', label: 'Borrarla' },
        { value: 'volver', label: 'Volver' },
      ],
    })
    if (p.isCancel(accion) || accion === 'volver') return
    if (accion === 'borrar') {
      try {
        guardarClave(DATOS, id, '')
        p.log.success('Clave borrada.')
      } catch (e) {
        p.log.error(e.message)
      }
      return
    }
  }
  const clave = await p.password({ message: 'Pegá la clave (no se muestra)', mask: '•' })
  if (p.isCancel(clave) || !String(clave).trim()) return
  try {
    guardarClave(DATOS, id, String(clave).trim())
    p.log.success('Clave guardada.')
  } catch (e) {
    p.log.error(e.message)
  }
}

async function subDesarrollador(accion) {
  switch (accion) {
    case undefined:
      await flujoDesarrollador()
      return 0
    case 'on':
    case 'encender':
      encender(DATOS)
      console.log('Modo desarrollador encendido.')
      console.log('Ojo: los flujos pueden correr comandos en este celu y bajar archivos. No compartas el enlace del panel.')
      console.log('Abrilo con: boticaria desarrollador abrir')
      return 0
    case 'off':
    case 'apagar':
      apagar(DATOS)
      console.log('Modo desarrollador apagado.')
      return 0
    case 'estado': {
      const claves = estadoClaves(DATOS)
      const cargadas = Object.keys(PROVEEDORES_IA)
        .filter((id) => claves[id])
        .map((id) => PROVEEDORES_IA[id].nombre)
      console.log(estaEncendido(DATOS) ? 'encendido' : 'apagado')
      console.log(`Claves de IA cargadas: ${cargadas.length ? cargadas.join(', ') : 'ninguna'}`)
      return 0
    }
    case 'claves':
      await menuClaves()
      return 0
    case 'abrir': {
      if (!estaEncendido(DATOS)) {
        console.log('Está apagado. Encendelo con: boticaria desarrollador on')
        return 1
      }
      if (!leerClave()) return falta()
      const info = await panelParaFlujos()
      if (info.error) {
        console.log(info.error)
        return 1
      }
      console.log(`Editor de flujos: ${aEditorDeFlujos(info.url)}`)
      console.log('El link tiene una llave privada: no lo compartas.')
      abrirEnNavegador(aEditorDeFlujos(info.url))
      return 0
    }
    default:
      console.log(AYUDA_DESARROLLADOR)
      return 1
  }
}

const AYUDA_DESARROLLADOR = `boticaria desarrollador: el modo desarrollador (flujos con nodos). Viene apagado.

Uso:
  boticaria desarrollador           menú del modo desarrollador
  boticaria desarrollador on        lo enciende (solo desde Termux)
  boticaria desarrollador off       lo apaga; los flujos quedan guardados
  boticaria desarrollador estado    muestra si está encendido y las claves cargadas
  boticaria desarrollador claves    carga o borra las claves de las IAs
  boticaria desarrollador abrir     abre el editor de flujos (con el modo encendido)`

async function flujoMica() {
  if (!(await asegurarGuardian({ soloPanel: true }))) {
    p.log.error('El guardián no arrancó. Mirá "Estado y registro".')
    return
  }
  const mica = await pedir('GET', '/mica')
  p.note(
    [mica.tieneClave ? 'Hay una clave guardada.' : 'Todavía no hay clave guardada.', 'La clave gratis se saca en https://console.groq.com/keys'].join('\n'),
    'Mica (IA)'
  )
  const opciones = [{ value: 'pegar', label: mica.tieneClave ? 'Cambiar la clave' : 'Pegar una clave' }]
  if (mica.tieneClave) opciones.push({ value: 'borrar', label: 'Borrar la clave guardada' })
  opciones.push({ value: 'volver', label: 'Volver' })
  const op = await p.select({ message: '¿Qué hacemos con la clave?', options: opciones })
  if (p.isCancel(op) || op === 'volver') return

  if (op === 'pegar') {
    const clave = await p.password({ message: 'Pegá la clave (vacío = cancelar)' })
    if (p.isCancel(clave) || !String(clave).trim()) return
    const r = await pedir('POST', '/mica/clave', { clave: String(clave).trim() })
    p.log.success(r.tieneClave ? 'Clave guardada. Mica ya puede usar la IA.' : 'No quedó ninguna clave guardada.')
    return
  }
  const ok = await p.confirm({ message: '¿Borramos la clave de Mica?', initialValue: false })
  if (p.isCancel(ok) || !ok) return
  await pedir('POST', '/mica/clave', { clave: '' })
  p.log.success('Clave borrada.')
}

async function flujoEstado() {
  const e = await estadoActual()
  const lineas = [`Estado: ${nombreEstado(e)}`, `Número: ${e.numero ? enmascarar(e.numero) : 'sin vincular'}`]
  if (e.activo) lineas.push(`Versión: ${e.version || '?'}`, `Solo panel: ${e.soloPanel ? 'sí' : 'no'}`)
  else lineas.push('El guardián no está andando.')
  p.note(lineas.join('\n'), 'Estado')
  const registro = ultimasLineas(40)
  console.log(pc.dim(registro.length ? registro.join('\n') : '(todavía no hay registro)'))
}

/** Termux:Boot: arranca el bot solo cuando se prende el teléfono. */
async function crearArranqueAutomatico() {
  const crear = await p.confirm({
    message: '¿Creamos el arranque automático al prender el teléfono? (necesita la app Termux:Boot de F-Droid)',
    initialValue: false,
  })
  if (p.isCancel(crear) || !crear) return
  const archivo = path.join(os.homedir(), '.termux', 'boot', 'boticaria')
  fs.mkdirSync(path.dirname(archivo), { recursive: true })
  fs.writeFileSync(archivo, CONTENIDO_BOOT, { mode: 0o700 })
  fs.chmodSync(archivo, 0o700)
  p.log.success(`Listo: ${archivo}. Abrí Termux:Boot una vez para que quede activo.`)
}

// ---------- que no se apague: batería y segundo plano (Termux) ----------

/** Lee una propiedad de Android con getprop. Si falla, devuelve ''. */
function propiedad(prop) {
  const r = spawnSync('getprop', [prop], { encoding: 'utf8' })
  return String(r.stdout || '').trim()
}

const DETALLES_TERMUX = ['start', '-a', 'android.settings.APPLICATION_DETAILS_SETTINGS', '-d', 'package:com.termux']

/** Abre un ajuste de Android con am, probando cada intento en orden. Devuelve true si alguno anduvo. */
function abrirAjuste(...intentos) {
  for (const args of intentos) {
    const r = spawnSync('am', args, { encoding: 'utf8', timeout: 15000 })
    const salida = `${r.stdout || ''}${r.stderr || ''}`
    if (r.status === 0 && !/Error|Exception|unable/i.test(salida)) {
      p.log.info('Cuando termines, volvé a Termux.')
      return true
    }
  }
  p.log.warn('No pude abrir ese ajuste: buscalo a mano en Ajustes → Apps → Termux.')
  return false
}

async function flujoBateria() {
  if (!String(process.env.PREFIX || '').includes('com.termux')) {
    p.note('Esto es para el celular (Termux).')
    return
  }
  const marca = propiedad('ro.product.manufacturer').toLowerCase()
  const esXiaomi =
    /xiaomi|redmi|poco/.test(marca) || Boolean(propiedad('ro.mi.os.version.name') || propiedad('ro.miui.ui.version.name'))
  const versionAndroid = propiedad('ro.build.version.release')
  const android = versionAndroid ? Number(versionAndroid) : NaN

  p.note(
    'Android cierra las apps que no estás mirando para ahorrar batería: si Termux queda minimizado, el bot se corta. Hacé estos pasos una sola vez.' +
      (esXiaomi ? ' Tu celular es Xiaomi: tiene pasos extra.' : ''),
    'Que no se apague'
  )

  const opciones = [
    { value: 'wakelock', label: '1. Mantener despierto (wake lock)', hint: 'Termux no se duerme' },
    { value: 'optimizacion', label: '2. Sin optimización de batería', hint: 'Android no la frena sola' },
  ]
  if (esXiaomi) {
    opciones.push({ value: 'autoarranque', label: '3. Inicio automático (Xiaomi)', hint: 'que Termux pueda arrancar solo' })
    opciones.push({ value: 'ahorro', label: '4. Ahorro de batería: Sin restricciones (Xiaomi)', hint: 'ajuste de HyperOS / MIUI' })
  } else {
    opciones.push({ value: 'app', label: '3. Batería de la app: Sin restricciones', hint: 'ajustes de Termux' })
  }
  opciones.push({ value: 'recientes', label: 'Fijar Termux en recientes', hint: 'el limpiador no la cierra' })
  if (Number.isNaN(android) || android >= 12) {
    opciones.push({ value: 'procesos', label: 'Procesos en segundo plano (Android 12+)', hint: 'opción de desarrollador' })
  }
  opciones.push({ value: 'boot', label: 'Arrancar solo al prender el celular', hint: 'necesita Termux:Boot (F-Droid)' })
  opciones.push({ value: 'listo', label: 'Listo' })

  for (;;) {
    const eleccion = await p.select({ message: '¿Qué paso hacemos?', options: opciones })
    if (p.isCancel(eleccion) || eleccion === 'listo') return

    if (eleccion === 'wakelock') {
      const r = spawnSync('termux-wake-lock', [], { stdio: 'ignore', timeout: 15000 })
      if (r.error?.code === 'ENOENT') p.log.warn('Falta termux-tools: pkg install termux-tools')
      else if (r.status === 0)
        p.log.success('Listo. Si Android pregunta si Termux puede funcionar en segundo plano, tocá «Permitir».')
      else p.log.warn('No pude activar el wake lock. Probá de nuevo.')
    } else if (eleccion === 'optimizacion') {
      p.log.message('Tocá «Permitir» (o buscá Termux y elegí «No optimizar»).')
      abrirAjuste(
        ['start', '-a', 'android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', '-d', 'package:com.termux'],
        ['start', '-a', 'android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS']
      )
    } else if (eleccion === 'autoarranque') {
      p.log.message('Buscá Termux y activalo.')
      abrirAjuste(
        ['start', '-n', 'com.miui.securitycenter/com.miui.permcenter.autostart.AutoStartManagementActivity'],
        DETALLES_TERMUX
      )
    } else if (eleccion === 'ahorro') {
      p.log.message('Elegí «Sin restricciones».')
      abrirAjuste(
        [
          'start',
          '-n',
          'com.miui.powerkeeper/.ui.HiddenAppsConfigActivity',
          '--es',
          'package_name',
          'com.termux',
          '--es',
          'package_label',
          'Termux',
        ],
        DETALLES_TERMUX
      )
    } else if (eleccion === 'app') {
      p.log.message(
        'Entrá a Batería y elegí «Sin restricciones». En Samsung además: Ajustes → Batería → Límites de uso en segundo plano → sacá Termux de «Apps en suspensión».'
      )
      abrirAjuste(DETALLES_TERMUX)
    } else if (eleccion === 'recientes') {
      p.note(
        esXiaomi
          ? 'Abrí las apps recientes, deslizá la tarjeta de Termux hacia abajo o mantenela apretada y tocá el candado. Así el limpiador no la cierra.'
          : 'Abrí las apps recientes, mantené apretada la tarjeta de Termux y tocá el candado. Así el limpiador no la cierra.'
      )
    } else if (eleccion === 'boot') {
      await crearArranqueAutomatico()
    } else if (eleccion === 'procesos') {
      p.note(
        'Android 12 o más nuevo corta los procesos que arranca Termux (el bot). En Opciones de desarrollador activá «Desactivar restricciones de procesos secundarios» (en inglés «Disable child process restrictions»). Para ver las Opciones de desarrollador: Ajustes → Acerca del teléfono → tocá 7 veces «Número de compilación» (en Xiaomi: «Versión de HyperOS/MIUI»). Desde una PC con adb también sirve: adb shell settings put global settings_enable_monitor_phantom_procs false'
      )
      const abrir = await p.confirm({ message: '¿Abro las Opciones de desarrollador?', initialValue: true })
      if (!p.isCancel(abrir) && abrir) {
        abrirAjuste(['start', '-a', 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS'])
      }
    }
  }
}

async function flujoActualizar() {
  const ok = await p.confirm({ message: '¿Actualizamos la boticaria ahora?', initialValue: true })
  if (p.isCancel(ok) || !ok) return
  p.log.step('Actualizando... no cierres Termux.')
  const codigo = await correr('bash', [path.join(RAIZ, 'instalar'), '--actualizar'])
  if (codigo === 0) p.log.success('Actualización terminada.')
  else p.log.error(`La actualización terminó con error (código ${codigo}). Mirá el mensaje de arriba.`)
}

/** Corre un comando mostrando su salida en esta terminal. Devuelve el código de salida. */
function correr(cmd, args) {
  return new Promise((resolver) => {
    const hijo = spawn(cmd, args, { stdio: 'inherit', cwd: RAIZ })
    hijo.on('error', (err) => {
      console.error(err.code === 'ENOENT' ? `No encontré "${cmd}" en este sistema.` : err.message)
      resolver(1)
    })
    hijo.on('exit', (codigo) => {
      restaurarTerminal()
      resolver(codigo ?? 1)
    })
  })
}

// ---------- subcomandos (texto plano, sin preguntas) ----------

async function subEstado() {
  if (!leerClave()) return falta()
  const e = await estadoActual()
  if (e.aviso) {
    console.log(e.aviso)
    return 1
  }
  if (!e.activo) {
    console.log('El bot está apagado.')
    return 1
  }
  console.log(`Estado: ${e.estado}`)
  console.log(`Número: ${e.numero ? enmascarar(e.numero) : 'sin vincular'}`)
  console.log(`Versión: ${e.version || '?'}`)
  console.log(`Solo panel: ${e.soloPanel ? 'sí' : 'no'}`)
  return 0
}

async function subEncender() {
  if (!leerClave()) return falta()
  const e = await estadoActual()
  if (e.activo && e.estado !== 'apagado') {
    console.log(`El bot ya está encendido (${nombreEstado(e)}).`)
    return 0
  }
  const estado = e.activo ? await pedir('POST', '/encender') : await asegurarGuardian({ soloPanel: false })
  if (!estado) {
    console.log('El guardián no arrancó. Mirá el registro: boticaria registro')
    return 1
  }
  console.log(`Bot encendido (${nombreEstado(estado)}).`)
  if (estado.estado === 'sin_vincular') console.log('WhatsApp no está vinculado. Usá: boticaria vincular <numero>')
  return 0
}

async function subApagar() {
  if (!leerClave()) return falta()
  const e = await estadoActual()
  if (!e.activo) {
    console.log('El bot ya estaba apagado.')
    return 0
  }
  await pedir('POST', '/apagar')
  console.log('Bot apagado.')
  return 0
}

async function subVincular(valor) {
  if (!leerClave()) return falta()
  const error = validarNumero(valor)
  if (error) {
    console.log(error)
    return 1
  }
  const e = await estadoActual()
  if (e.numero) {
    console.log(`Ya está vinculado al ${enmascarar(e.numero)}. Para cambiarlo, cerrá la sesión desde el menú.`)
    return 1
  }
  if (!(await asegurarGuardian({ soloPanel: true }))) {
    console.log('El guardián no arrancó. Mirá el registro: boticaria registro')
    return 1
  }
  await pedir('POST', '/vincular', { numero: normalizarNumero(valor) })

  let cancelado = false
  const alCtrlC = () => {
    cancelado = true
  }
  process.once('SIGINT', alCtrlC)
  const r = await seguirVinculacion({
    cancelado: () => cancelado,
    alCodigo: (st) => {
      mostrarCodigo(st.codigo)
      console.log(`Código: ${st.codigo}. Esperando que lo escribas en WhatsApp (Ctrl+C cancela).`)
    },
    alTick: () => {},
  })
  process.removeListener('SIGINT', alCtrlC)

  if (r.ok) {
    console.log('WhatsApp vinculado. El bot ya se conecta.')
    return 0
  }
  if (r.cancelado) console.log('Cancelado. No se vinculó nada.')
  else if (r.vencido) console.log('Se venció el código. Probá de nuevo.')
  else console.log(r.error || 'No se pudo vincular.')
  return 1
}

async function subPanel(red) {
  if (!leerClave()) return falta()
  let info = null
  if (await webActivo()) {
    info = leerWeb()
    // si ya anda con el mismo alcance, se reusa el link; si no, se reinicia para aplicar --red
    if (Boolean(info?.urlsRed?.length) !== red) {
      await apagarWeb()
      info = null
    }
  }
  if (!info) {
    if (!(await asegurarGuardian({ soloPanel: true }))) {
      console.log('El guardián no arrancó. Mirá el registro: boticaria registro')
      return 1
    }
    info = await encenderWeb({ red })
    if (!info?.url) {
      console.log(`El panel no arrancó. Mirá ${ARCHIVO_WEB_LOG}`)
      return 1
    }
  }
  console.log(`Panel: ${info.url}`)
  if (red && info.urlsRed?.length) for (const u of info.urlsRed) console.log(`Desde la PC (misma Wi-Fi): ${u}`)
  console.log('El link tiene una llave privada: no lo compartas.')
  return 0
}

function subRegistro() {
  const lineas = ultimasLineas(40)
  console.log(lineas.length ? lineas.join('\n') : '(todavía no hay registro)')
  return 0
}

async function subActualizar() {
  if (!leerClave()) return falta()
  return correr('bash', [path.join(RAIZ, 'instalar'), '--actualizar'])
}

// ---------- arranque ----------

async function principal() {
  p.updateSettings({ messages: { cancel: 'Cancelado', error: 'Algo salió mal' } })
  const [orden, ...resto] = process.argv.slice(2)
  if (orden === undefined) {
    await menuPrincipal()
    return 0
  }
  switch (orden) {
    case 'estado':
      return subEstado()
    case 'encender':
      return subEncender()
    case 'apagar':
      return subApagar()
    case 'vincular':
      return subVincular(resto.join(''))
    case 'panel':
      return subPanel(resto.includes('--red'))
    case 'registro':
      return subRegistro()
    case 'musica':
    case 'música':
      if (!resto.length) {
        console.log('Uso: boticaria musica <qué querés escuchar>')
        return 1
      }
      abrirPrograma('ytfzf', [resto.join(' ')])
      return 0
    case 'archivos':
      abrirPrograma('ranger', [])
      return 0
    case 'actualizar':
      return subActualizar()
    case 'desarrollador':
    case 'dev':
      return subDesarrollador(resto[0])
    case 'bateria':
    case 'segundo-plano':
      return flujoBateria()
    case 'ayuda':
    case '--help':
    case '-h':
      console.log(AYUDA)
      return 0
    default:
      console.log(`No conozco el comando "${orden}".\n`)
      console.log(AYUDA)
      return 1
  }
}

// Si el proceso corta (Ctrl+C, señal del sistema), la terminal vuelve a la normalidad antes de salir.
process.on('exit', restaurarTerminal)
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(senal, () => {
    // si otro flujo escucha Ctrl+C (la vinculación lo usa para cancelar), le dejamos el control
    if (senal === 'SIGINT' && process.listenerCount('SIGINT') > 1) return
    restaurarTerminal()
    process.exit(130)
  })
}

principal()
  .then((codigo) => process.exit(codigo ?? 0))
  .catch((err) => {
    console.error(mensajeDe(err))
    process.exit(1)
  })
