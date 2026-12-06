// Motor de los flujos (modo desarrollador): ejecuta los dibujos de nodos que arma el editor del panel.
//   - dispararFlujos: se llama con cada mensaje que llega al bot y arranca los flujos que coinciden.
//   - iniciarReloj: revisa cada tanto los disparadores por tiempo (cada N minutos y a una hora fija).
//   - correrDesde: ejecuta un flujo desde un nodo, nodo por nodo, siguiendo las conexiones.
//   - probarFlujo: corre un flujo con un mensaje de prueba sin mandar nada a WhatsApp.
// No importa nada de WhatsApp: los efectos (responder, enviar, reaccionar, Mica...) llegan por «herramientas».
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import vm from 'node:vm'
import { datosDeNodo, normalizarFlujo, nombreDeVariable, PROVEEDORES_IA, TIPOS_NODO } from './flujos-tipos.js'
import * as Avanzado from './flujos-avanzado.js'

const MAX_CORRIDAS_POR_CHAT = 5
const TIMEOUT_HTTP_MS = 15000
const TOPE_HTTP_CARACTERES = 512 * 1024
const TOPE_CODIGO_CARACTERES = 50000
const TOPE_TEXTO_VARIABLE = 500
const TOPE_TEXTO_PASO = 160
const TOPE_RELLENAR = 10000
const CLAVE_RUTA = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MAX_AMBITOS = 5000
const MAX_VARIABLES_AMBITO = 200
const MAX_TEXTO_MEMORIA = 2000
const ESPERA_GUARDADO_MS = 1000
const MENSAJE_HTTP = 'La dirección tiene que empezar con http:// o https://'
const SEPARADOR_PALABRA = '[^\\p{L}\\p{N}_]'

const pad = (n) => String(n).padStart(2, '0')
const recortar = (s, max) => String(s).slice(0, max)
// Los errores que tira el código del usuario vienen de otro contexto de vm: no pasan «instanceof Error».
const mensajeDe = (e) => (e && typeof e.message === 'string' ? e.message : String(e))
const tieneSalida = (tipo, salida) => TIPOS_NODO[tipo]?.salidas.includes(salida) === true

/** Asigna una propiedad aunque la clave sea «__proto__» u otra rara. */
function fijar(objeto, clave, valor) {
  Object.defineProperty(objeto, clave, { value: valor, writable: true, enumerable: true, configurable: true })
}

/** Anota en el historial sin dejar que un error se escape (anotar puede ser sync o async). */
function anotarSeguro(herramientas, texto, nivel) {
  try {
    const r = herramientas?.anotar?.(texto, nivel)
    if (r && typeof r.catch === 'function') r.catch(() => {})
  } catch {
    // El historial no puede tirar abajo el flujo.
  }
}

// ---------- plantillas ----------

function valorDeRuta(datos, ruta) {
  let actual = datos
  for (const parte of ruta.split('.')) {
    if (actual === null || typeof actual !== 'object' || !Object.hasOwn(actual, parte)) return undefined
    actual = actual[parte]
  }
  return actual
}

/** Reemplaza {variable} o {a.b.0.c} por su valor. Lo que no es una variable (como un JSON) queda igual. */
export function rellenar(plantilla, vars = {}) {
  if (typeof plantilla !== 'string') return ''
  const salida = plantilla.replace(/\{([^{}]*)\}/g, (completo, ruta) => {
    if (!CLAVE_RUTA.test(ruta)) return completo
    const valor = valorDeRuta(vars, ruta)
    if (valor === undefined || valor === null) return ''
    if (typeof valor === 'object') return JSON.stringify(valor) ?? ''
    return String(valor)
  })
  return salida.slice(0, TOPE_RELLENAR)
}

// ---------- fechas y variables base ----------

function zonaValida(zona) {
  if (typeof zona !== 'string' || !zona) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zona })
    return true
  } catch {
    return false
  }
}

/** Hora, fecha y día de la semana de un instante, en la zona (o en la hora local si la zona no sirve). */
export function partesEnZona(fecha, zona = '') {
  const opciones = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
  if (zonaValida(zona)) opciones.timeZone = zona
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', opciones).formatToParts(fecha).map((x) => [x.type, x.value]))
  const y = Number(p.year)
  const m = Number(p.month)
  const d = Number(p.day)
  const h = Number(p.hour) % 24
  const min = Number(p.minute)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return { y, m, d, h, min, dow, hora: `${pad(h)}:${pad(min)}`, fecha: `${pad(d)}/${pad(m)}/${y}`, dia: DIAS[dow] }
}

/** Las variables que siempre existen para un evento. */
export function variablesBase(evento, { ahora = new Date(), zona = '' } = {}) {
  const e = evento || {}
  const t = partesEnZona(ahora, zona)
  return {
    texto: String(e.texto ?? ''),
    args: String(e.args ?? ''),
    comando: String(e.comando ?? ''),
    autor: String(e.autor ?? ''),
    numero: String(e.numero ?? ''),
    chat: String(e.chat ?? ''),
    grupo: String(e.grupo ?? ''),
    medio: String(e.medio ?? ''),
    hora: t.hora,
    fecha: t.fecha,
    dia: t.dia,
    azar: 1 + Math.floor(Math.random() * 100),
    mencion: primeraMencion(e),
  }
}

/** El primer número mencionado: lo que mandó WhatsApp (menciones) o, si no, un @número del texto. */
function primeraMencion(e) {
  const lista = Array.isArray(e.menciones) ? e.menciones : []
  const primera = lista.map((m) => String(m).split('@')[0].replace(/D/g, '')).find((m) => m.length >= 6)
  if (primera) return primera
  const enTexto = String(e.texto ?? '').match(/@(d{6,15})/)
  return enTexto ? enTexto[1] : ''
}

// ---------- disparadores ----------

const escaparRegex = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

function coincidePalabra(modo, palabras, texto) {
  const lista = String(palabras ?? '')
  if (modo === 'regex') {
    try {
      return new RegExp(lista, 'iu').test(texto.slice(0, 2000))
    } catch {
      return false
    }
  }
  const pals = lista.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean)
  const limpio = texto.trim().toLowerCase()
  if (modo === 'exacto') return pals.some((p) => limpio === p)
  if (modo === 'empieza') return pals.some((p) => limpio.startsWith(p))
  return pals.some((p) => new RegExp(`(^|${SEPARADOR_PALABRA})${escaparRegex(p)}($|${SEPARADOR_PALABRA})`, 'iu').test(texto))
}

/** ¿Este disparador de mensajes arranca con este evento? (los de reloj nunca, acá). */
export function coincide(nodo, evento) {
  if (!nodo || !evento) return false
  const d = datosDeNodo(nodo.tipo, nodo.datos)
  const esMensaje = evento.tipo === 'mensaje'
  const texto = typeof evento.texto === 'string' ? evento.texto : ''
  switch (nodo.tipo) {
    case 'disparador.comando':
      return esMensaje && evento.esComando === true && evento.comando === d.nombre
    case 'disparador.palabra':
      return esMensaje && !evento.esComando && !evento.deMi && texto.trim() !== '' && coincidePalabra(d.modo, d.palabras, texto)
    case 'disparador.mensaje':
      if (!esMensaje || evento.esComando || evento.deMi || texto.trim() === '') return false
      if (d.donde === 'grupos') return evento.esGrupo === true
      if (d.donde === 'privados') return evento.esGrupo !== true
      return true
    case 'disparador.medio':
      return esMensaje && !evento.deMi && Boolean(evento.medio) && (d.tipoMedio === 'cualquiera' || evento.medio === d.tipoMedio)
    default:
      return false
  }
}

// Corridas en curso por chat (para no arrancar más de MAX_CORRIDAS_POR_CHAT a la vez).
const enCurso = new Map()

async function correrControlado(flujo, nodo, evento, herramientas, opciones, chat) {
  try {
    await correrDesde(flujo, nodo, evento, herramientas, opciones)
  } finally {
    const quedan = (enCurso.get(chat) || 1) - 1
    if (quedan > 0) enCurso.set(chat, quedan)
    else enCurso.delete(chat)
  }
}

/** Arranca los flujos activos cuyo disparador coincide con el evento. Devuelve enseguida. */
export function dispararFlujos(flujos, evento, herramientas, opciones = {}) {
  let consumido = false
  const corridas = []
  const chat = String(evento?.chat ?? '')
  for (const flujo of Array.isArray(flujos) ? flujos : []) {
    if (flujo?.activo !== true) continue
    for (const nodo of flujo.nodos || []) {
      if (TIPOS_NODO[nodo.tipo]?.categoria !== 'disparador' || !coincide(nodo, evento)) continue
      if (nodo.tipo === 'disparador.comando') consumido = true
      const cuantas = enCurso.get(chat) || 0
      if (cuantas >= MAX_CORRIDAS_POR_CHAT) {
        anotarSeguro(herramientas, 'Demasiados flujos a la vez en este chat: se saltea uno.', 'error')
        continue
      }
      enCurso.set(chat, cuantas + 1)
      corridas.push(correrControlado(flujo, nodo, evento, herramientas, opciones, chat))
    }
  }
  return { consumido, corridas: Promise.allSettled(corridas).then(() => undefined) }
}

// ---------- memoria ----------

function limpiarValor(valor) {
  if (typeof valor === 'number' || typeof valor === 'boolean') return valor
  if (typeof valor === 'string') return valor.slice(0, MAX_TEXTO_MEMORIA)
  let texto
  try {
    texto = JSON.stringify(valor)
  } catch {
    texto = undefined
  }
  return (texto ?? '').slice(0, MAX_TEXTO_MEMORIA)
}

function cargarMemoria(archivo) {
  const datos = new Map()
  if (!archivo) return datos
  let crudo
  try {
    crudo = JSON.parse(readFileSync(archivo, 'utf8'))
  } catch {
    return datos // no existe o está roto: se empieza vacío
  }
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return datos
  for (const [ambito, vars] of Object.entries(crudo).slice(-MAX_AMBITOS)) {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) continue
    const mapa = new Map()
    for (const [nombre, valor] of Object.entries(vars).slice(0, MAX_VARIABLES_AMBITO)) mapa.set(nombre, limpiarValor(valor))
    datos.set(ambito, mapa)
  }
  return datos
}

function crearMemoriaCon(archivo) {
  const datos = cargarMemoria(archivo)
  let pendiente = null

  const guardarYa = () => {
    if (pendiente) {
      clearTimeout(pendiente)
      pendiente = null
    }
    if (!archivo) return
    try {
      const obj = {}
      for (const [ambito, vars] of datos) fijar(obj, ambito, Object.fromEntries(vars))
      const tmp = `${archivo}.tmp`
      writeFileSync(tmp, JSON.stringify(obj))
      renameSync(tmp, archivo)
    } catch {
      // Si no se pudo guardar, queda en RAM y se vuelve a intentar con el próximo cambio.
    }
  }

  const programar = () => {
    if (!archivo || pendiente) return
    pendiente = setTimeout(guardarYa, ESPERA_GUARDADO_MS)
    pendiente.unref?.()
  }

  return {
    obtener(ambito, nombre) {
      return datos.get(ambito)?.get(nombre)
    },
    poner(ambito, nombre, valor) {
      let vars = datos.get(ambito)
      if (!vars) {
        if (datos.size >= MAX_AMBITOS) datos.delete(datos.keys().next().value)
        vars = new Map()
        datos.set(ambito, vars)
      }
      if (!vars.has(nombre) && vars.size >= MAX_VARIABLES_AMBITO) return
      vars.set(nombre, limpiarValor(valor))
      programar()
    },
    todas(ambito) {
      return Object.fromEntries(datos.get(ambito) || [])
    },
    guardarYa,
  }
}

/** Memoria que sobrevive reinicios (archivo JSON, se guarda con un pequeño retraso). */
export function crearMemoria(archivo = 'flujos-memoria.json') {
  return crearMemoriaCon(archivo)
}

/** Memoria solo en RAM (para pruebas o cuando no hace falta guardar). */
export function crearMemoriaEnRam() {
  return crearMemoriaCon(null)
}

// ---------- nodos ----------

/** «+54 9 11 2233-4455» → 5491122334455@s.whatsapp.net; un id de grupo o de cuenta se deja igual. null si no sirve. */
function jidDeChat(texto) {
  const chat = String(texto ?? '').trim()
  if (/^\+?[\d\s-]{6,25}$/.test(chat)) return `${chat.replace(/\D/g, '')}@s.whatsapp.net`
  if (/(@g\.us|@s\.whatsapp\.net|@lid)$/.test(chat)) return chat
  return null
}

const minutosDe = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

const numeroDeTexto = (s) => {
  const t = String(s).trim().replace(/,/g, '.')
  return t === '' ? NaN : Number(t)
}

function claveDeAlcance(alcance, ctx) {
  if (alcance === 'chat') return ctx.chatKey
  if (alcance === 'persona') return ctx.personaKey
  if (alcance === 'global') return 'global'
  return null
}

function diaCoincide(dias, dow) {
  if (dias === 'semana') return dow >= 1 && dow <= 5
  if (dias === 'finde') return dow === 0 || dow === 6
  return true
}

/** Ejecuta un nodo. Devuelve la salida por la que sigue (o null) y la nota para el historial. */
async function ejecutarNodo(nodo, ctx) {
  const d = datosDeNodo(nodo.tipo, nodo.datos)
  const vars = ctx.vars
  const h = ctx.herramientas

  switch (nodo.tipo) {
    case 'disparador.comando':
    case 'disparador.palabra':
    case 'disparador.mensaje':
    case 'disparador.medio':
    case 'disparador.intervalo':
    case 'disparador.horario':
      return { salida: 'siguiente', nota: '' }

    case 'condicion.texto': {
      let a = rellenar(d.valor, vars)
      let b = rellenar(d.comparar, vars)
      if (!d.mayusculas) {
        a = a.toLowerCase()
        b = b.toLowerCase()
      }
      let cumple
      switch (d.operador) {
        case 'contiene': cumple = a.includes(b); break
        case 'igual': cumple = a === b; break
        case 'empieza': cumple = a.startsWith(b); break
        case 'termina': cumple = a.endsWith(b); break
        case 'regex': {
          let re
          try {
            re = new RegExp(b, d.mayusculas ? 'u' : 'iu')
          } catch {
            throw new Error(`La expresión no es válida: ${b}`)
          }
          cumple = re.test(a)
          break
        }
        case 'vacio': cumple = a.trim() === ''; break
        default: cumple = false
      }
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'condicion.numero': {
      const a = numeroDeTexto(rellenar(d.a, vars))
      const b = numeroDeTexto(rellenar(d.b, vars))
      let cumple
      if (Number.isNaN(a) || Number.isNaN(b)) cumple = false
      else {
        switch (d.operador) {
          case 'mayor': cumple = a > b; break
          case 'menor': cumple = a < b; break
          case 'igual': cumple = a === b; break
          case 'distinto': cumple = a !== b; break
          case 'mayorIgual': cumple = a >= b; break
          case 'menorIgual': cumple = a <= b; break
          default: cumple = false
        }
      }
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'condicion.chat': {
      const cumple = ctx.evento.esGrupo === true
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Es un grupo' : 'Es un privado' }
    }

    case 'condicion.persona': {
      const nivel = ctx.evento.nivel
      const cumple = d.nivel === 'dueno' ? nivel === 'dueno' : nivel === 'dueno' || nivel === 'admin'
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'condicion.medio': {
      const medio = ctx.evento.medio
      const cumple = Boolean(medio) && (d.tipoMedio === 'cualquiera' || medio === d.tipoMedio)
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'condicion.hora': {
      const ahoraMin = minutosDe(partesEnZona(ctx.ahora(), ctx.zona).hora)
      const desde = minutosDe(d.desde)
      const hasta = minutosDe(d.hasta)
      let cumple
      if (desde === hasta) cumple = false
      else if (desde < hasta) cumple = desde <= ahoraMin && ahoraMin < hasta
      else cumple = ahoraMin >= desde || ahoraMin < hasta
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'condicion.azar': {
      const cumple = ctx.azar() * 100 < d.porcentaje
      return { salida: cumple ? 'si' : 'no', nota: cumple ? 'Sí' : 'No' }
    }

    case 'logica.variable': {
      const nombre = nombreDeVariable(d.nombre, 'mivariable')
      const valor = rellenar(d.valor, vars)
      if (d.alcance !== 'flujo') {
        const clave = claveDeAlcance(d.alcance, ctx)
        if (clave) ctx.memoria.poner(clave, nombre, valor)
      }
      fijar(vars, nombre, valor)
      return { salida: 'siguiente', nota: `Guardó ${nombre} = ${recortar(valor, 60)}` }
    }

    case 'logica.contador': {
      const nombre = nombreDeVariable(d.nombre, 'contador')
      const clave = claveDeAlcance(d.alcance, ctx) || 'global'
      const actual = Number(ctx.memoria.obtener(clave, nombre)) || 0
      let nuevo
      switch (d.operacion) {
        case 'sumar': nuevo = actual + d.cantidad; break
        case 'restar': nuevo = actual - d.cantidad; break
        case 'reiniciar': nuevo = 0; break
        default: nuevo = actual // leer
      }
      if (d.operacion !== 'leer') ctx.memoria.poner(clave, nombre, nuevo)
      fijar(vars, nombre, nuevo)
      return { salida: 'siguiente', nota: `${nombre} = ${nuevo}` }
    }

    case 'logica.esperar': {
      const segundos = Number(d.segundos) || 0
      await ctx.esperar(segundos * 1000)
      return { salida: 'siguiente', nota: `Esperó ${segundos} s` }
    }

    case 'logica.azar': {
      const conectadas = ['1', '2', '3'].filter((s) => ctx.conexiones.some((c) => c.desde === nodo.id && c.salida === s))
      if (!conectadas.length) return { salida: null, nota: 'No hay caminos conectados' }
      const indice = Math.min(conectadas.length - 1, Math.floor(ctx.azar() * conectadas.length))
      const elegida = conectadas[indice]
      return { salida: elegida, nota: `Camino ${elegida}` }
    }

    case 'logica.codigo': {
      const copia = JSON.parse(JSON.stringify(vars))
      let devuelto
      try {
        devuelto = vm.runInNewContext(`'use strict';(function(vars){\n${d.codigo}\n})(vars)`, { vars: copia }, { timeout: 1000 })
      } catch (e) {
        if (/timed out/i.test(mensajeDe(e))) throw new Error('El código tardó demasiado (más de 1 segundo).')
        throw e
      }
      if (devuelto && typeof devuelto.then === 'function') throw new Error('El código no puede ser asíncrono.')
      if (devuelto !== null && typeof devuelto === 'object' && !Array.isArray(devuelto)) {
        const texto = JSON.stringify(devuelto) ?? '{}'
        if (texto.length > TOPE_CODIGO_CARACTERES) throw new Error('El código devolvió algo demasiado grande.')
        const nuevo = JSON.parse(texto)
        for (const clave of Object.keys(nuevo)) {
          const nombre = nombreDeVariable(clave, null)
          if (nombre) fijar(vars, nombre, nuevo[clave])
        }
      }
      return { salida: 'ok', nota: 'Código ejecutado' }
    }

    case 'logica.detener':
      return { salida: null, nota: 'Terminó el flujo' }

    case 'accion.responder': {
      const texto = rellenar(d.texto, vars).trim()
      if (!texto) return { salida: 'siguiente', nota: 'Mensaje vacío: no se mandó nada' }
      await h.responder(texto, { citar: d.citar })
      return { salida: 'siguiente', nota: `Respondió: ${texto}` }
    }

    case 'accion.enviar': {
      const chat = rellenar(d.chat, vars).trim()
      const jid = jidDeChat(chat)
      if (!jid) throw new Error(`El chat «${chat}» no es válido.`)
      const texto = rellenar(d.texto, vars).trim()
      await h.enviar(jid, texto)
      return { salida: 'siguiente', nota: `Envió a ${chat}: ${texto}` }
    }

    case 'accion.reaccionar': {
      if (ctx.evento.tipo !== 'mensaje') return { salida: 'siguiente', nota: 'No hay mensaje al que reaccionar' }
      await h.reaccionar(d.emoji)
      return { salida: 'siguiente', nota: `Reaccionó con ${d.emoji}` }
    }

    case 'accion.comando': {
      let texto = rellenar(d.texto, vars).trim()
      if (!/^[\/!.]/.test(texto)) texto = `/${texto}`
      await h.comando(texto)
      return { salida: 'siguiente', nota: `Usó el comando ${texto}` }
    }

    case 'accion.mica': {
      const respuesta = await h.mica(rellenar(d.pregunta, vars))
      const nombre = nombreDeVariable(d.variable, 'respuesta')
      fijar(vars, nombre, String(respuesta ?? ''))
      return { salida: 'ok', nota: `Mica contestó: se guardó en ${nombre}` }
    }

    case 'accion.http': {
      const url = rellenar(d.url, vars).trim()
      let destino
      try {
        destino = new URL(url)
      } catch {
        throw new Error(MENSAJE_HTTP)
      }
      if (destino.protocol !== 'http:' && destino.protocol !== 'https:') throw new Error(MENSAJE_HTTP)

      const cabeceras = new Map()
      for (const linea of rellenar(d.cabeceras, vars).split(/\r?\n/)) {
        if (!linea.trim()) continue
        const i = linea.indexOf(':')
        if (i < 0) continue
        const nombre = linea.slice(0, i).trim()
        if (!nombre || /[^A-Za-z0-9-]/.test(nombre)) continue
        cabeceras.set(nombre.toLowerCase(), linea.slice(i + 1).trim())
      }

      let cuerpo
      if (d.metodo === 'POST' || d.metodo === 'PUT') {
        cuerpo = rellenar(d.cuerpo, vars) || undefined
        const inicio = (cuerpo || '').trim()
        if ((inicio.startsWith('{') || inicio.startsWith('[')) && !cabeceras.has('content-type')) {
          cabeceras.set('content-type', 'application/json')
        }
      }

      if (typeof ctx.fetchImpl !== 'function') throw new Error('No hay forma de hacer pedidos a internet en este entorno.')
      const controlador = new AbortController()
      let timer
      const vence = new Promise((_, rechazar) => {
        timer = setTimeout(() => {
          controlador.abort()
          rechazar(new Error('La página tardó demasiado en contestar.'))
        }, TIMEOUT_HTTP_MS)
      })
      const pedir = async () => {
        const respuesta = await ctx.fetchImpl(destino.href, {
          method: d.metodo,
          headers: Object.fromEntries(cabeceras),
          body: cuerpo,
          signal: controlador.signal,
        })
        // una respuesta gigante llenaría la memoria del celular: se corta antes de leerla
        const largo = Number(respuesta.headers?.get?.('content-length'))
        if (largo > 5 * 1024 * 1024) throw new Error('La respuesta es demasiado grande (más de 5 MB).')
        const texto = await respuesta.text()
        return { respuesta, texto: texto.length > TOPE_HTTP_CARACTERES ? texto.slice(0, TOPE_HTTP_CARACTERES) : texto }
      }
      let pedido
      try {
        pedido = await Promise.race([pedir(), vence])
      } finally {
        clearTimeout(timer)
      }

      const { respuesta, texto } = pedido
      const tipo = respuesta.headers?.get?.('content-type') || ''
      const inicio = texto.trim()
      let valor = texto
      if (tipo.includes('json') || inicio.startsWith('{') || inicio.startsWith('[')) {
        try {
          valor = JSON.parse(texto)
        } catch {
          valor = texto
        }
      }
      const nombre = nombreDeVariable(d.variable, 'resultado')
      fijar(vars, nombre, valor)
      fijar(vars, `${nombre}_estado`, respuesta.status)
      if (!respuesta.ok) {
        const msg = `La página contestó ${respuesta.status}`
        fijar(vars, 'error', msg)
        return { salida: 'error', nota: msg }
      }
      return { salida: 'ok', nota: `${d.metodo} → ${respuesta.status}` }
    }

    case 'accion.registro': {
      const texto = rellenar(d.texto, vars)
      await h.anotar(texto, 'info')
      return { salida: 'siguiente', nota: `Anotado: ${texto}` }
    }

    // ---------- avanzado ----------

    case 'logica.extraer': {
      const r = ctx.avanzado.extraerDatos(rellenar(d.texto, vars))
      for (const [clave, valor] of Object.entries(r)) fijar(vars, clave, valor)
      const hallado = { enlace: r.enlace, etiqueta: r.etiqueta, mencion: r.mencion, numero: r.numero_hallado, email: r.email }
      const cumple = d.buscar === 'algo' ? Object.values(hallado).some(Boolean) : Boolean(hallado[d.buscar])
      const encontrados = Object.entries(hallado).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
      return { salida: cumple ? 'si' : 'no', nota: encontrados.length ? `Encontró ${encontrados.join(', ')}` : 'No encontró nada' }
    }

    case 'avanzado.ia': {
      const proveedor = PROVEEDORES_IA[d.proveedor]
      const nombre = nombreDeVariable(d.variable, 'respuesta')
      const pregunta = rellenar(d.pregunta, vars).trim()
      if (!pregunta) throw new Error('La pregunta está vacía.')
      const claveCharla = `ia_${nodo.id}`
      let historial = []
      if (d.memoria) {
        try {
          historial = JSON.parse(ctx.memoria.obtener(ctx.chatKey, claveCharla) || '[]')
        } catch {
          historial = []
        }
        if (!Array.isArray(historial)) historial = []
      }
      const clave = proveedor.clave ? String((await h.claveIA?.(d.proveedor)) || '') : ''
      const r = await ctx.avanzado.preguntarIA({
        proveedor: d.proveedor,
        modelo: rellenar(d.modelo, vars).trim(),
        url: rellenar(d.url, vars).trim(),
        clave,
        sistema: rellenar(d.sistema, vars),
        mensajes: [...historial, { role: 'user', content: pregunta }],
        fetchImpl: ctx.fetchImpl,
      })
      fijar(vars, nombre, r.texto)
      if (d.memoria) ctx.memoria.poner(ctx.chatKey, claveCharla, charlaQueEntra([...historial, { role: 'user', content: pregunta }, { role: 'assistant', content: r.texto }]))
      return { salida: 'ok', nota: `${proveedor.nombre} (${r.modelo}) contestó: ${r.texto}` }
    }

    case 'avanzado.sql': {
      const nombre = nombreDeVariable(d.variable, 'filas')
      const r = await ctx.avanzado.consultarSQL({
        dir: ctx.dirDatos,
        base: d.base.trim(),
        consulta: d.consulta,
        parametros: lineasConVariables(d.parametros, vars),
        soloLectura: ctx.prueba,
      })
      fijar(vars, nombre, r.filas)
      fijar(vars, `${nombre}_cantidad`, r.cantidad)
      fijar(vars, `${nombre}_primera`, r.filas[0] ?? {})
      fijar(vars, `${nombre}_cambios`, r.cambios)
      fijar(vars, `${nombre}_id`, r.id ?? '')
      const resumen = r.cantidad ? `${r.cantidad} fila${r.cantidad === 1 ? '' : 's'}${r.cortado ? ' (cortado en 500)' : ''}` : `${r.cambios} cambio${r.cambios === 1 ? '' : 's'}`
      return { salida: 'ok', nota: r.aviso || resumen }
    }

    case 'avanzado.descargar': {
      const nombre = nombreDeVariable(d.variable, 'descarga')
      const r = await enFila(colaDescargas, () =>
        ctx.avanzado.descargarEnlace({
          dir: ctx.dirDatos,
          texto: rellenar(d.enlace, vars),
          entregar: d.entregar,
          calidad: d.calidad,
          buscar: d.buscar,
          maxMB: d.maxMB,
          soloDatos: ctx.prueba,
          fetchImpl: ctx.fetchImpl,
        }),
      )
      fijar(vars, nombre, r.datos)
      try {
        if (r.texto) await h.responder(r.texto, { citar: true })
        for (const archivo of r.archivos) await h.enviarArchivo(archivo, { citar: true })
      } finally {
        ctx.avanzado.borrarArchivos(r.archivos)
      }
      const que = r.archivos.length ? `mandó ${r.archivos.map((a) => a.tipo).join(' y ')}` : ctx.prueba ? 'en la prueba no se baja' : 'sin archivos'
      return { salida: 'ok', nota: `${r.datos.titulo || r.datos.url} — ${que}${r.datos.aviso ? ` (${r.datos.aviso})` : ''}` }
    }

    case 'avanzado.archivo': {
      const url = rellenar(d.origen, vars).trim()
      if (!url) throw new Error('Falta la dirección del archivo.')
      const leyenda = rellenar(d.leyenda, vars).trim()
      if (ctx.prueba) {
        await h.enviarArchivo({ ruta: '', tipo: d.tipo, nombre: url, mimetype: '' }, { leyenda })
        return { salida: 'ok', nota: `Mandaría ${url} (en la prueba no se baja)` }
      }
      const archivo = await enFila(colaDescargas, () => ctx.avanzado.bajarArchivo({ dir: ctx.dirDatos, url, tipo: d.tipo, maxMB: 50, fetchImpl: ctx.fetchImpl }))
      try {
        await h.enviarArchivo(archivo, { leyenda })
      } finally {
        ctx.avanzado.borrarArchivos([archivo])
      }
      return { salida: 'ok', nota: `Mandó ${archivo.tipo}: ${archivo.nombre}` }
    }

    case 'avanzado.grupo': {
      const escrito = rellenar(d.grupo, vars).trim()
      const jid = escrito || (ctx.evento.esGrupo ? String(ctx.evento.chat || '') : '')
      if (!/^[\w.-]+@g\.us$/.test(jid)) throw new Error(escrito ? 'El grupo tiene que ser un id que termina en @g.us.' : 'Esto no pasó en un grupo: poné el id del grupo (…@g.us).')
      let valor = rellenar(d.valor, vars).trim()
      if (d.accion === 'nombre' || d.accion === 'descripcion') {
        if (d.accion === 'nombre' && !valor) throw new Error('Falta el nombre nuevo del grupo.')
        valor = d.accion === 'nombre' ? valor.slice(0, 100) : valor.slice(0, 2000)
      } else if (d.accion === 'sacar' || d.accion === 'admin' || d.accion === 'quitarAdmin') {
        const persona = jidDeChat(valor.replace(/^@/, ''))
        if (!persona || persona.endsWith('@g.us')) throw new Error('Falta a quién: un número o {mencion}.')
        valor = persona
      } else {
        valor = ''
      }
      await h.grupo(jid, d.accion, valor)
      const nombres = TIPOS_NODO['avanzado.grupo'].campos[0].opciones
      return { salida: 'ok', nota: `${nombres[d.accion]}${valor ? `: ${valor}` : ''}` }
    }

    case 'avanzado.termux': {
      const nombre = nombreDeVariable(d.variable, 'salida')
      if (ctx.prueba) {
        fijar(vars, nombre, '(en la prueba no se corre)')
        fijar(vars, `${nombre}_codigo`, 0)
        return { salida: 'ok', nota: 'En la prueba no se corre el comando' }
      }
      const entorno = {}
      for (const v of ['texto', 'args', 'comando', 'autor', 'numero', 'chat', 'grupo', 'mencion']) entorno[`BOTI_${v.toUpperCase()}`] = String(vars[v] ?? '')
      const r = await ctx.avanzado.correrTermux({ comando: d.comando, argumentos: lineasConVariables(d.argumentos, vars), entorno, segundos: d.segundos })
      fijar(vars, nombre, r.salida)
      fijar(vars, `${nombre}_codigo`, r.codigo)
      if (r.codigo !== 0) {
        const ultima = r.salida.split('\n').pop() || ''
        const msg = `El comando terminó con error (${r.codigo})${ultima ? `: ${recortar(ultima, 200)}` : ''}`
        fijar(vars, 'error', msg)
        return { salida: 'error', nota: msg }
      }
      return { salida: 'ok', nota: r.salida ? `Imprimió: ${r.salida}` : 'Comando terminado' }
    }

    default:
      throw new Error(`Este tipo de nodo no se conoce: ${nodo.tipo}`)
  }
}

/** Un valor por renglón (con variables). Los renglones vacíos del final no cuentan. */
function lineasConVariables(plantilla, vars) {
  const lineas = String(plantilla ?? '').split(/\r?\n/)
  while (lineas.length && !lineas[lineas.length - 1].trim()) lineas.pop()
  return lineas.map((l) => rellenar(l, vars))
}

/** La charla con la IA, recortada para que entre en la memoria (se van los mensajes más viejos). */
function charlaQueEntra(mensajes) {
  let lista = mensajes.map((m) => ({ role: m.role, content: recortar(m.content, 500) }))
  let texto = JSON.stringify(lista)
  while (texto.length > MAX_TEXTO_MEMORIA - 50 && lista.length > 2) {
    lista = lista.slice(2)
    texto = JSON.stringify(lista)
  }
  return texto.length > MAX_TEXTO_MEMORIA - 50 ? '[]' : texto
}

// Las descargas pesan: como mucho dos a la vez en todo el bot, el resto espera su turno.
const colaDescargas = { activas: 0, max: 2, esperando: [] }

async function enFila(cola, tarea) {
  if (cola.activas >= cola.max) await new Promise((seguir) => cola.esperando.push(seguir))
  else cola.activas++
  try {
    return await tarea()
  } finally {
    // el lugar pasa directo al que espera (así nadie se cuela en el medio)
    const siguiente = cola.esperando.shift()
    if (siguiente) siguiente()
    else cola.activas--
  }
}

// ---------- recorrido ----------

const paso = (nodo, salida, t0, nota) => ({
  nodo: nodo.id,
  tipo: nodo.tipo,
  salida,
  ms: Date.now() - t0,
  nota: recortar(nota ?? '', TOPE_TEXTO_PASO),
})

function parar(ctx, mensaje) {
  ctx.parar = true
  if (!ctx.error) ctx.error = mensaje
}

async function visitar(id, ctx) {
  if (ctx.parar) return
  const nodo = ctx.porId.get(id)
  if (!nodo) return
  if (ctx.pasos.length >= ctx.maxPasos) {
    parar(ctx, `El flujo dio demasiadas vueltas (más de ${ctx.maxPasos} pasos).`)
    return
  }
  if (Date.now() - ctx.inicio > ctx.maxMs) {
    parar(ctx, 'El flujo tardó demasiado.')
    return
  }

  const t0 = Date.now()
  let salida = null
  let nota = ''
  try {
    const r = await ejecutarNodo(nodo, ctx)
    salida = r.salida
    nota = r.nota
  } catch (e) {
    const mensaje = mensajeDe(e)
    if (tieneSalida(nodo.tipo, 'error')) {
      fijar(ctx.vars, 'error', mensaje)
      salida = 'error'
      nota = mensaje
    } else {
      // Sin salida de error: se corta esta rama y se avisa en el historial.
      ctx.pasos.push(paso(nodo, null, t0, mensaje))
      if (!ctx.error) ctx.error = mensaje
      anotarSeguro(ctx.herramientas, `Flujo «${ctx.flujo.nombre}»: ${mensaje}`, 'error')
      return
    }
  }

  ctx.pasos.push(paso(nodo, salida, t0, nota))
  if (salida === null) return
  for (const c of ctx.conexiones) {
    if (c.desde !== nodo.id || c.salida !== salida) continue
    await visitar(c.hacia, ctx)
    if (ctx.parar) return
  }
}

function variablesParaSalir(vars) {
  const copia = JSON.parse(JSON.stringify(vars))
  for (const clave of Object.keys(copia)) {
    if (typeof copia[clave] === 'string' && copia[clave].length > TOPE_TEXTO_VARIABLE) copia[clave] = copia[clave].slice(0, TOPE_TEXTO_VARIABLE)
  }
  return copia
}

/** Ejecuta el flujo desde nodoInicio. Nunca tira error: lo cuenta en el resultado. */
export async function correrDesde(flujo, nodoInicio, evento, herramientas, opciones = {}) {
  const ev = evento || {}
  const memoria = opciones.memoria || crearMemoriaEnRam()
  const ahora = opciones.ahora || (() => new Date())
  const zona = opciones.zona || ''
  const chatKey = `chat:${String(ev.chat ?? '')}`
  const personaKey = `persona:${ev.numero || ev.chat || ''}`
  const vars = {
    ...memoria.todas('global'),
    ...memoria.todas(personaKey),
    ...memoria.todas(chatKey),
    ...variablesBase(ev, { ahora: ahora(), zona }),
  }
  const conexiones = Array.isArray(flujo.conexiones) ? flujo.conexiones : []
  const ctx = {
    flujo,
    evento: ev,
    herramientas,
    memoria,
    vars,
    ahora,
    zona,
    azar: opciones.azar || Math.random,
    esperar: opciones.esperar || ((ms) => new Promise((resolver) => setTimeout(resolver, ms))),
    fetchImpl: opciones.fetchImpl || globalThis.fetch,
    // bloques avanzados: se pueden reemplazar en las pruebas; dirDatos es donde quedan bases y descargas
    avanzado: { ...Avanzado, ...(opciones.avanzado || {}) },
    dirDatos: opciones.dirDatos || '.',
    prueba: opciones.prueba === true,
    maxPasos: opciones.maxPasos ?? 200,
    maxMs: opciones.maxMs ?? 600000,
    inicio: Date.now(),
    chatKey,
    personaKey,
    conexiones,
    porId: new Map((flujo.nodos || []).map((n) => [n.id, n])),
    pasos: [],
    error: '',
    parar: false,
  }

  await visitar(nodoInicio.id, ctx)
  return { pasos: ctx.pasos, variables: variablesParaSalir(ctx.vars), error: ctx.error }
}

// ---------- prueba desde el panel ----------

function completarEvento(entrada) {
  const e = entrada || {}
  const ev = {
    tipo: 'mensaje',
    texto: '',
    esComando: false,
    comando: '',
    args: '',
    medio: '',
    esGrupo: false,
    chat: 'prueba@s.whatsapp.net',
    grupo: '',
    autor: 'Prueba',
    numero: '5490000000000',
    nivel: 'dueno',
    deMi: false,
    ...e,
  }
  ev.texto = typeof e.texto === 'string' ? e.texto : ''
  const t = ev.texto.trim()
  const esComandoTexto = /^[\/!.]/.test(t)
  const resto = esComandoTexto ? t.slice(1).trim() : ''
  const partes = resto.match(/^(\S*)\s*([\s\S]*)$/)
  if (typeof e.esComando !== 'boolean') ev.esComando = esComandoTexto
  if (typeof e.comando !== 'string') ev.comando = esComandoTexto ? (partes?.[1] || '').toLowerCase() : ''
  if (typeof e.args !== 'string') ev.args = esComandoTexto ? (partes?.[2] || '').trim() : ''
  return ev
}

/** Corre el flujo con un mensaje de prueba y devuelve lo que habría hecho, sin mandar nada. */
export async function probarFlujo(flujo, evento = {}, opciones = {}) {
  const f = normalizarFlujo(flujo)
  if (!f) return { pasos: [], salidas: [], variables: {}, error: 'El flujo no se entiende.', aviso: '' }

  const ev = completarEvento(evento)
  const disparadores = f.nodos.filter((n) => TIPOS_NODO[n.tipo].categoria === 'disparador')
  if (!disparadores.length) return { pasos: [], salidas: [], variables: {}, error: 'El flujo no tiene disparador.', aviso: '' }

  let inicio = null
  let aviso = ''
  if (opciones.nodoInicio) inicio = disparadores.find((n) => n.id === opciones.nodoInicio) || null
  if (!inicio) inicio = disparadores.find((n) => coincide(n, ev)) || null
  if (!inicio) {
    inicio = disparadores.find((n) => n.tipo === 'disparador.intervalo' || n.tipo === 'disparador.horario') || null
    if (inicio) aviso = `Se probó desde «${TIPOS_NODO[inicio.tipo].nombre}», como si hubiera llegado la hora.`
  }
  if (!inicio) {
    inicio = disparadores[0]
    aviso = `El mensaje de prueba no activa ningún disparador: se probó desde «${TIPOS_NODO[inicio.tipo].nombre}».`
  }

  const salidas = []
  const herramientas = {
    responder: async (texto) => { salidas.push({ tipo: 'responder', texto }) },
    enviar: async (chat, texto) => { salidas.push({ tipo: 'enviar', chat, texto }) },
    reaccionar: async (texto) => { salidas.push({ tipo: 'reaccionar', texto }) },
    comando: async (texto) => { salidas.push({ tipo: 'comando', texto }) },
    mica: async (pregunta) => {
      salidas.push({ tipo: 'mica', texto: pregunta })
      return opciones.respuestaMica || '(acá iría la respuesta de Mica)'
    },
    anotar: async (texto) => { salidas.push({ tipo: 'registro', texto }) },
    enviarArchivo: async (archivo, extra = {}) => { salidas.push({ tipo: 'archivo', texto: `${archivo.tipo}: ${archivo.nombre}${extra.leyenda ? ` — ${extra.leyenda}` : ''}` }) },
    grupo: async (jid, accion, valor) => { salidas.push({ tipo: 'grupo', texto: `${accion}${valor ? `: ${valor}` : ''} (${jid})` }) },
    claveIA: opciones.claveIA || (async () => ''),
  }

  const r = await correrDesde(f, inicio, ev, herramientas, {
    memoria: crearMemoriaEnRam(),
    esperar: async () => {},
    fetchImpl: opciones.fetchImpl,
    maxMs: 60000,
    prueba: true,
    dirDatos: opciones.dirDatos,
    avanzado: opciones.avanzado,
  })

  const porId = new Map(f.nodos.map((n) => [n.id, n]))
  const pasos = r.pasos.map((p) => {
    if (p.tipo !== 'logica.esperar') return p
    const segundos = porId.get(p.nodo)?.datos?.segundos
    return { ...p, nota: `Esperó ${segundos} s (en la prueba no se espera)` }
  })

  return { pasos, salidas, variables: r.variables, error: r.error, aviso }
}

// ---------- reloj ----------

/** Revisa cada tanto los disparadores de intervalo y de horario, y arranca los flujos que tocan. */
export function iniciarReloj({ flujos = () => [], herramientasPara, opciones = () => ({}), ahora = () => new Date(), intervaloMs = 30000 } = {}) {
  const ultimoIntervalo = new Map()
  const ultimoHorario = new Map()
  const avisados = new Set()

  const herramientasDe = (jid) => {
    try {
      return herramientasPara(jid)
    } catch {
      return {}
    }
  }

  function disparar(flujo, nodo, chatCrudo, clave, opts) {
    const jid = jidDeChat(chatCrudo)
    if (!jid) {
      if (!avisados.has(clave)) {
        avisados.add(clave)
        const quien = nodo.tipo === 'disparador.horario' ? 'por horario' : 'de intervalo'
        anotarSeguro(herramientasDe(''), `Flujo «${flujo.nombre}»: el disparador ${quien} no tiene un chat válido.`, 'error')
      }
      return
    }
    const evento = {
      tipo: 'reloj',
      texto: '',
      esComando: false,
      comando: '',
      args: '',
      medio: '',
      esGrupo: jid.endsWith('@g.us'),
      chat: jid,
      grupo: '',
      autor: '',
      numero: '',
      nivel: 'dueno',
      deMi: true,
    }
    try {
      correrDesde(flujo, nodo, evento, herramientasDe(jid), opts).catch(() => {})
    } catch (e) {
      anotarSeguro(herramientasDe(''), `Flujo «${flujo.nombre}»: ${mensajeDe(e)}`, 'error')
    }
  }

  function revisar() {
    const instante = ahora()
    const ms = instante.getTime()
    const opts = opciones() || {}
    const zona = opts.zona || ''
    const vigentes = new Set()
    for (const flujo of flujos() || []) {
      for (const nodo of flujo?.nodos || []) {
        if (nodo.tipo !== 'disparador.intervalo' && nodo.tipo !== 'disparador.horario') continue
        const clave = `${flujo.id}:${nodo.id}`
        vigentes.add(clave)
        if (flujo.activo !== true) continue
        const d = datosDeNodo(nodo.tipo, nodo.datos)

        if (nodo.tipo === 'disparador.intervalo') {
          if (!ultimoIntervalo.has(clave)) {
            ultimoIntervalo.set(clave, ms)
            continue
          }
          if (ms - ultimoIntervalo.get(clave) < d.minutos * 60000) continue
          ultimoIntervalo.set(clave, ms)
          disparar(flujo, nodo, d.chat, clave, opts)
          continue
        }

        const t = partesEnZona(instante, zona)
        if (t.hora !== d.hora || !diaCoincide(d.dias, t.dow)) continue
        if (ultimoHorario.get(clave) === t.fecha) continue
        ultimoHorario.set(clave, t.fecha)
        disparar(flujo, nodo, d.chat, clave, opts)
      }
    }
    for (const mapa of [ultimoIntervalo, ultimoHorario]) {
      for (const clave of mapa.keys()) if (!vigentes.has(clave)) mapa.delete(clave)
    }
    for (const clave of avisados) if (!vigentes.has(clave)) avisados.delete(clave)
  }

  const timer = setInterval(() => {
    try {
      revisar()
    } catch {
      // Un error de revisión no puede parar el reloj.
    }
  }, intervaloMs)
  timer.unref?.()

  return { parar: () => clearInterval(timer), revisar }
}
