// Modo desarrollador: editor visual de flujos (tipo n8n) del panel web de la boticaria.
// Script clásico en una IIFE. Sin CDN, sin handlers inline y sin eval (ver la CSP de web/servidor.mjs).
// Los tipos de nodo, las categorías y los límites vienen de GET /api/flujos/tipos (bot/flujos-tipos.js).
;(function () {
  'use strict'

  // ================= constantes y estado =================

  const CLAVE_TOKEN = 'boticaToken'
  const CLAVE_BORRADOR = 'boticaFlujosBorrador'
  const MSG_RED = 'No se pudo hablar con el bot. Revisá que el panel siga encendido en Termux.'
  const MSG_TOKEN = 'Abrí esta página con el link que muestra Termux: boticaria → Modo desarrollador.'
  const MSG_APAGADO = 'El modo desarrollador está apagado. Se enciende solo desde Termux, para que nadie lo pueda prender desde el panel.'
  const ID_VALIDO = /^[A-Za-z0-9_-]{1,40}$/
  const ANCHO_NODO = 200
  const CABECERA = 30
  const GRILLA = 10
  const MAX_DESHACER = 60
  const ESCALA_MIN = 0.3
  const ESCALA_MAX = 2
  const PASO_PUNTOS = 28
  const MAX_ARCHIVO = 2 * 1024 * 1024
  const ETIQUETA_SALIDA = { si: 'sí', no: 'no', ok: 'ok', error: 'error', 1: '1', 2: '2', 3: '3' }
  const CLASE_SALIDA = { si: 'cnx-verde', ok: 'cnx-verde', no: 'cnx-rojo', error: 'cnx-rojo' }
  const TIPOS_CON_CHAT = ['disparador.intervalo', 'disparador.horario']

  const estado = {
    token: '',
    tipos: null, // respuesta de GET /api/flujos/tipos
    flujos: [],
    flujoId: null,
    seleccion: null, // { tipo: 'nodo', id } | { tipo: 'cnx', desde, salida, hacia } | null
    hojaForzada: false, // en el celular: abre la hoja de ajustes del flujo a mano
    guardadoSnap: '[]', // JSON de los flujos tal como los tiene el bot
    deshacer: [],
    rehacer: [],
    tipeo: { clave: null, timer: 0 },
    borradorActivo: false,
    timerBorrador: 0,
    guardando: false,
    escala: 1,
    panX: 0,
    panY: 0,
    punteros: new Map(),
    gesto: null,
    elNodos: new Map(), // id -> tarjeta
    elCnx: new Map(), // clave -> { grupo, hit, vis, c }
    resaltados: new Map(), // id de nodo -> número de paso (Probar)
    timerResaltado: 0,
    pendientes: new Set(),
    ultimoCampo: null, // último campo de texto tocado en el inspector
    dialogo: null,
    grupos: [],
  }

  const D = {} // elementos fijos del DOM, se buscan una vez al arrancar

  // ================= utilidades =================

  const $ = (sel, raiz = document) => raiz.querySelector(sel)
  const $$ = (sel, raiz = document) => Array.from(raiz.querySelectorAll(sel))

  function el(tag, clase, texto) {
    const e = document.createElement(tag)
    if (clase) e.className = clase
    if (texto !== undefined && texto !== null) e.textContent = texto
    return e
  }

  function svgEl(tag, clase) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
    if (clase) e.setAttribute('class', clase)
    return e
  }

  const AZAR = '0123456789abcdefghijklmnopqrstuvwxyz'
  function azar(n) {
    let s = ''
    for (let i = 0; i < n; i++) s += AZAR[Math.floor(Math.random() * AZAR.length)]
    return s
  }
  // Un id nuevo ('n' o 'f' + 8 caracteres), que no esté en "usados" (si se pasa).
  function nuevoId(prefijo, usados) {
    let id
    do {
      id = prefijo + azar(8)
    } while (usados && usados.has(id))
    if (usados) usados.add(id)
    return id
  }

  const acotar = (v, a, b) => Math.min(b, Math.max(a, v))
  const alGrilla = (v) => Math.round(v / GRILLA) * GRILLA
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  const puntoMedio = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const esAngosto = () => window.matchMedia('(max-width: 759px)').matches
  const lim = () => estado.tipos.limites

  function avisar(texto, tipo) {
    const t = el('div', 'toast' + (tipo === 'error' ? ' toast-error' : ''), texto)
    t.setAttribute('role', 'status')
    D.toasts.append(t)
    setTimeout(() => t.remove(), 3000)
  }

  function slugificar(texto) {
    const s = String(texto || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
    return s || 'flujo'
  }

  function descargar(blob, nombre) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = nombre
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }

  // Definiciones del catálogo. Son funciones puras (reciben el catálogo) para poder probarlas en Node.
  function definicionTipo(tipos, tipo) {
    return tipos && tipos.tipos && Object.prototype.hasOwnProperty.call(tipos.tipos, tipo) ? tipos.tipos[tipo] : null
  }
  const tipoDe = (tipo) => definicionTipo(estado.tipos, tipo)
  const catDe = (cat) => estado.tipos.categorias[cat]
  const salidasDe = (tipo) => (tipoDe(tipo) ? tipoDe(tipo).salidas : [])
  const nombreTipo = (tipo) => (tipoDe(tipo) ? tipoDe(tipo).nombre : tipo)
  const esDisparador = (tipo) => !!tipoDe(tipo) && tipoDe(tipo).categoria === 'disparador'

  function datosDefecto(tipos, tipo) {
    const d = {}
    const def = definicionTipo(tipos, tipo)
    for (const campo of def ? def.campos : []) d[campo.clave] = campo.defecto
    return d
  }

  function valorCampo(nodo, campo) {
    const v = nodo.datos ? nodo.datos[campo.clave] : undefined
    return v === undefined || v === null ? campo.defecto : v
  }

  const nodoDe = (f, id) => (f ? f.nodos.find((n) => n.id === id) || null : null)
  const flujoActual = () => estado.flujos.find((f) => f.id === estado.flujoId) || null
  const estaSucio = () => JSON.stringify(estado.flujos) !== estado.guardadoSnap
  const esCampo = (n) => !!n && (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.tagName === 'SELECT' || n.isContentEditable)

  // ================= API =================

  class ErrorApi extends Error {
    constructor(mensaje, estadoHttp, apagado = false) {
      super(mensaje)
      this.estado = estadoHttp
      this.apagado = apagado // true cuando el guardián dice que el modo desarrollador está apagado
    }
  }

  // Todas las llamadas al guardián pasan por acá. Lanza ErrorApi con el mensaje ya listo para mostrar.
  async function api(metodo, ruta, cuerpo) {
    const opciones = {
      method: metodo,
      headers: { 'x-token': estado.token, 'Content-Type': 'application/json' },
      cache: 'no-store',
    }
    if (cuerpo !== undefined) opciones.body = JSON.stringify(cuerpo)
    let r
    try {
      r = await fetch('/api' + ruta, opciones)
    } catch (e) {
      throw new ErrorApi(MSG_RED, 0)
    }
    let datos = null
    try {
      datos = await r.json()
    } catch (e) {
      datos = null
    }
    if (r.status === 401) throw new ErrorApi(MSG_TOKEN, 401)
    if (r.status === 403 && datos && datos.codigo === 'apagado') {
      throw new ErrorApi(datos.mensaje || MSG_APAGADO, 403, true)
    }
    if (r.status >= 400) throw new ErrorApi((datos && datos.mensaje) || 'Algo salió mal.', r.status)
    return datos
  }

  function gestionarError(err) {
    if (err.apagado) return mostrarApagado()
    if (err.estado === 401) return mostrarAviso(MSG_TOKEN)
    avisar(err.message || MSG_RED, 'error')
  }

  // El token viene en el link (#t=...). Se guarda en la pestaña y se borra del link (igual que puente-web.js).
  function leerToken() {
    const coincidencia = /[#&]t=([^&]*)/.exec(location.hash)
    const valido = !!coincidencia && /^[0-9a-f]{32}$/.test(coincidencia[1])
    let token = ''
    try {
      if (valido) sessionStorage.setItem(CLAVE_TOKEN, coincidencia[1])
      token = valido ? coincidencia[1] : sessionStorage.getItem(CLAVE_TOKEN) || ''
    } catch (e) {
      token = valido ? coincidencia[1] : ''
    }
    if (coincidencia) {
      try {
        history.replaceState(history.state, '', location.pathname + location.search)
      } catch (e) {
        // si no se puede cambiar el link, queda como está
      }
    }
    return token
  }

  // Pantalla de aviso. Con apagado=true muestra el comando para encender el modo desarrollador.
  // No toca el borrador local (localStorage): los cambios sin guardar siguen ahí al recargar.
  function mostrarAviso(texto, apagado = false) {
    cerrarDialogo()
    D.app.hidden = true
    D.cargando.hidden = true
    D.textoAviso.textContent = texto
    D.bloqueApagado.hidden = !apagado
    D.volverAviso.hidden = !apagado
    D.reintentarAviso.textContent = apagado ? 'Ya lo encendí' : 'Reintentar'
    D.pantallaAviso.hidden = false
  }

  function mostrarApagado() {
    mostrarAviso(MSG_APAGADO, true)
  }

  async function cargarTodo() {
    try {
      estado.tipos = await api('GET', '/flujos/tipos')
      const r = await api('GET', '/flujos')
      if (r.desarrollador === false) return mostrarApagado()
      estado.flujos = Array.isArray(r.flujos) ? r.flujos : []
    } catch (err) {
      if (err.apagado) return mostrarApagado()
      return mostrarAviso(err.estado === 401 ? MSG_TOKEN : err.message)
    }
    estado.guardadoSnap = JSON.stringify(estado.flujos)
    estado.flujoId = estado.flujos.length ? estado.flujos[0].id : null
    cargarGrupos()
    D.cargando.hidden = true
    D.app.hidden = false
    renderPaleta()
    renderTodo()
    encajar()
    ofrecerBorrador()
  }

  // Los grupos son opcionales: si el bot está apagado, se ignora el error.
  function cargarGrupos() {
    api('GET', '/grupos-whatsapp')
      .then((r) => {
        estado.grupos = Array.isArray(r.grupos) ? r.grupos : []
        D.datalistGrupos.replaceChildren(
          ...estado.grupos.map((g) => {
            const o = el('option', '', g.nombre || '')
            o.value = g.jid
            return o
          }),
        )
      })
      .catch(() => {})
  }

  // ================= render =================

  function renderTodo() {
    renderSelector()
    renderLienzo()
    renderInspector()
    actualizarHoja()
    actualizarSucio()
  }

  function renderSelector() {
    const sel = D.selFlujo
    sel.replaceChildren()
    if (!estado.flujos.length) {
      const o = el('option', '', 'Sin flujos')
      o.value = ''
      sel.append(o)
      sel.disabled = true
      return
    }
    sel.disabled = false
    for (const f of estado.flujos) {
      const o = el('option', '', (f.nombre || 'Flujo sin nombre') + (f.activo ? '' : ' (apagado)'))
      o.value = f.id
      sel.append(o)
    }
    sel.value = estado.flujoId || ''
  }

  function renderPaleta() {
    const lista = D.listaPaleta
    lista.replaceChildren()
    const puedeArrastrar = !window.matchMedia('(pointer: coarse)').matches
    for (const [catId, cat] of Object.entries(estado.tipos.categorias)) {
      const grupo = el('section', 'grupo-paleta')
      grupo.style.setProperty('--cat', cat.color)
      const cab = el('h3', 'grupo-cab')
      cab.append(el('span', 'icono', cat.icono), el('span', '', cat.nombre))
      grupo.append(cab)
      for (const [tipo, def] of Object.entries(estado.tipos.tipos)) {
        if (def.categoria !== catId) continue
        const b = el('button', 'item-paleta')
        b.type = 'button'
        b.dataset.tipo = tipo
        b.title = def.descripcion
        b.setAttribute('aria-label', def.nombre + '. ' + def.descripcion)
        b.append(el('strong', '', def.nombre), el('span', 'ayuda', def.descripcion))
        if (puedeArrastrar) {
          b.draggable = true
          b.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', tipo)
            e.dataTransfer.effectAllowed = 'copy'
          })
        }
        grupo.append(b)
      }
      lista.append(grupo)
    }
  }

  function renderLienzo() {
    const f = flujoActual()
    estado.elNodos = new Map()
    const tarjetas = []
    if (f) {
      for (const nodo of f.nodos) {
        const tarjeta = crearElementoNodo(nodo)
        estado.elNodos.set(nodo.id, tarjeta)
        tarjetas.push(tarjeta)
      }
    }
    D.mundo.replaceChildren(D.svg, ...tarjetas)
    D.vacio.hidden = !!(f && f.nodos.length)
    D.vacio.textContent = estado.flujos.length
      ? 'Este flujo está vacío. Agregá un nodo desde la paleta (en el celular, con + Nodo).'
      : 'No hay flujos todavía. Creá uno con Nuevo o mirá Ejemplos.'
    renderConexiones()
    actualizarEstadosNodos()
    aplicarVista()
  }

  // Una tarjeta de nodo. Usa textContent (nunca innerHTML) porque los datos son texto del usuario.
  function crearElementoNodo(nodo) {
    const def = tipoDe(nodo.tipo)
    const cat = catDe(def.categoria)
    const card = el('div', 'nodo')
    card.dataset.nodo = nodo.id
    card.tabIndex = 0
    card.setAttribute('role', 'button')
    card.setAttribute('aria-label', def.nombre)
    card.style.setProperty('--cat', cat.color)
    card.style.left = nodo.x + 'px'
    card.style.top = nodo.y + 'px'
    card.style.height = CABECERA + cuerpoAlto(nodo.tipo) + 'px'

    const cab = el('div', 'nodo-cab')
    cab.append(el('span', 'icono', cat.icono), el('span', 'nodo-nombre', def.nombre))
    const cuerpo = el('div', 'nodo-cuerpo')
    cuerpo.style.height = cuerpoAlto(nodo.tipo) + 'px'
    const lineas = resumenNodo(nodo)
    for (const linea of lineas) cuerpo.append(el('div', 'linea-resumen', linea))
    card.append(cab, cuerpo)

    if (def.categoria !== 'disparador') {
      const pe = el('span', 'puerto puerto-entrada')
      pe.style.top = puertoEntradaY(nodo) + 'px'
      pe.title = 'Entrada'
      card.append(pe)
    }
    const salidas = def.salidas
    salidas.forEach((s, i) => {
      const ps = el('span', 'puerto puerto-salida')
      ps.dataset.salida = s
      ps.style.top = puertoSalidaY(nodo, i) + 'px'
      ps.title = 'Arrastrá desde acá para conectar'
      ps.setAttribute('aria-label', 'Salida ' + (ETIQUETA_SALIDA[s] || 'siguiente'))
      card.append(ps)
      if (s !== 'siguiente') {
        const et = el('span', 'etiqueta-puerto', ETIQUETA_SALIDA[s] || s)
        et.style.top = puertoSalidaY(nodo, i) + 'px'
        card.append(et)
      }
    })
    return card
  }

  function resumenNodo(nodo) {
    const def = tipoDe(nodo.tipo)
    const lineas = []
    if (TIPOS_CON_CHAT.includes(nodo.tipo) && !String((nodo.datos || {}).chat || '').trim()) {
      lineas.push('⚠ Falta elegir el chat')
    }
    for (const campo of def.campos.slice(0, 2)) lineas.push(textoCampo(campo, valorCampo(nodo, campo)))
    return lineas
  }

  function textoCampo(campo, v) {
    let t
    if (campo.tipo === 'booleano') t = v ? 'Sí' : 'No'
    else if (campo.tipo === 'opcion') t = (campo.opciones && campo.opciones[v]) || String(v)
    else if (campo.tipo === 'comando') t = '/' + String(v || '')
    else t = v === undefined || v === null ? '' : String(v)
    t = t.replace(/\s+/g, ' ').trim()
    if (!t) return '—'
    return t.length > 40 ? t.slice(0, 39) + '…' : t
  }

  function cuerpoAlto(tipo) {
    return Math.max(46, salidasDe(tipo).length * 24 + 10)
  }
  function puertoSalidaY(nodo, i) {
    const n = salidasDe(nodo.tipo).length
    return CABECERA + (cuerpoAlto(nodo.tipo) * (i + 1)) / (n + 1)
  }
  function puertoEntradaY(nodo) {
    return CABECERA + cuerpoAlto(nodo.tipo) / 2
  }

  // Estado visual de una tarjeta: sin entrada, falta el chat, seleccionada, ejecutada en Probar.
  function aplicarEstadoNodo(card, nodo, f, entrantes) {
    const def = tipoDe(nodo.tipo)
    const sel = estado.seleccion
    const faltaChat = TIPOS_CON_CHAT.includes(nodo.tipo) && !String((nodo.datos || {}).chat || '').trim()
    card.classList.toggle('sin-entrada', def.categoria !== 'disparador' && !entrantes.has(nodo.id))
    card.classList.toggle('falta-chat', faltaChat)
    card.classList.toggle('seleccionado', !!sel && sel.tipo === 'nodo' && sel.id === nodo.id)
    card.classList.toggle('ejecutado', estado.resaltados.has(nodo.id))
    if (faltaChat) card.title = 'Falta elegir el chat'
    else card.removeAttribute('title')
    let insignia = card.querySelector('.insignia')
    if (estado.resaltados.has(nodo.id)) {
      if (!insignia) {
        insignia = el('span', 'insignia')
        card.append(insignia)
      }
      insignia.textContent = String(estado.resaltados.get(nodo.id))
    } else if (insignia) {
      insignia.remove()
    }
  }

  function actualizarEstadosNodos() {
    const f = flujoActual()
    if (!f) return
    const entrantes = new Set(f.conexiones.map((c) => c.hacia))
    for (const nodo of f.nodos) {
      const card = estado.elNodos.get(nodo.id)
      if (card) aplicarEstadoNodo(card, nodo, f, entrantes)
    }
  }

  // Vuelve a dibujar una sola tarjeta (al cambiar sus datos).
  function refrescarNodo(id) {
    const f = flujoActual()
    const nodo = nodoDe(f, id)
    const viejo = estado.elNodos.get(id)
    if (!nodo || !viejo) return
    const nueva = crearElementoNodo(nodo)
    viejo.replaceWith(nueva)
    estado.elNodos.set(id, nueva)
    aplicarEstadoNodo(nueva, nodo, f, new Set(f.conexiones.map((c) => c.hacia)))
  }

  function actualizarBarra() {
    const f = flujoActual()
    D.activoBarra.disabled = !f
    D.activoBarra.checked = !!(f && f.activo)
    for (const a of ['duplicar', 'borrar', 'probar', 'ajustes']) {
      for (const b of $$(`[data-accion="${a}"]`)) b.disabled = !f
    }
    for (const b of $$('[data-accion="exportar"]')) b.disabled = !estado.flujos.length
    D.btnDeshacer.disabled = !estado.deshacer.length
    D.btnRehacer.disabled = !estado.rehacer.length
    const sucio = estaSucio()
    D.btnGuardar.disabled = !sucio || estado.guardando
    D.puntoSucio.hidden = !sucio
  }

  function actualizarBanners() {
    const f = flujoActual()
    D.bannerDisparador.hidden = !(f && !f.nodos.some((n) => esDisparador(n.tipo)))
  }

  // Lo que se hace después de cada cambio de datos: barra, banners y borrador.
  function actualizarSucio() {
    actualizarBarra()
    actualizarBanners()
    programarBorrador()
  }

  function actualizarHoja() {
    const angosto = esAngosto()
    D.inspector.classList.toggle('abierta', angosto && (!!estado.seleccion || estado.hojaForzada))
    D.velo.hidden = !(angosto && D.paleta.classList.contains('abierta'))
  }

  // ================= lienzo: pan, zoom y gestos =================

  function aplicarVista() {
    D.mundo.style.transform = `translate(${estado.panX}px, ${estado.panY}px) scale(${estado.escala})`
    D.mundo.style.setProperty('--s', String(estado.escala))
    D.lienzo.style.backgroundPosition = `${estado.panX}px ${estado.panY}px`
    D.lienzo.style.backgroundSize = `${PASO_PUNTOS * estado.escala}px ${PASO_PUNTOS * estado.escala}px`
  }

  // Zoom alrededor de un punto de la pantalla (coordenadas del lienzo).
  function zoomEn(cx, cy, nueva) {
    const s0 = estado.escala
    const s1 = acotar(nueva, ESCALA_MIN, ESCALA_MAX)
    const wx = (cx - estado.panX) / s0
    const wy = (cy - estado.panY) / s0
    estado.escala = s1
    estado.panX = cx - wx * s1
    estado.panY = cy - wy * s1
    aplicarVista()
  }

  function zoomCentro(factor) {
    zoomEn(D.lienzo.clientWidth / 2, D.lienzo.clientHeight / 2, estado.escala * factor)
  }

  // Encaja todos los nodos del flujo en la pantalla.
  function encajar() {
    const f = flujoActual()
    const w = D.lienzo.clientWidth
    const h = D.lienzo.clientHeight
    if (!f || !f.nodos.length) {
      estado.escala = 1
      estado.panX = w / 2
      estado.panY = h / 2
      return aplicarVista()
    }
    const pad = 40
    const minX = Math.min(...f.nodos.map((n) => n.x))
    const minY = Math.min(...f.nodos.map((n) => n.y))
    const maxX = Math.max(...f.nodos.map((n) => n.x + ANCHO_NODO))
    const maxY = Math.max(...f.nodos.map((n) => n.y + CABECERA + cuerpoAlto(n.tipo)))
    const bw = maxX - minX
    const bh = maxY - minY
    const s = acotar(Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh), ESCALA_MIN, 1.2)
    estado.escala = s
    estado.panX = (w - bw * s) / 2 - minX * s
    estado.panY = (h - bh * s) / 2 - minY * s
    aplicarVista()
  }

  function coordLienzo(e) {
    const r = D.lienzo.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const aMundo = (p) => ({ x: (p.x - estado.panX) / estado.escala, y: (p.y - estado.panY) / estado.escala })

  // Agrupa actualizaciones en un solo cuadro de animación.
  function programar(clave, fn) {
    if (estado.pendientes.has(clave)) return
    estado.pendientes.add(clave)
    requestAnimationFrame(() => {
      estado.pendientes.delete(clave)
      fn()
    })
  }

  function centroVisible() {
    return aMundo({ x: D.lienzo.clientWidth / 2, y: D.lienzo.clientHeight / 2 })
  }

  // En el celu la hoja de propiedades tapa la mitad de abajo del lienzo:
  // si el nodo elegido quedó debajo (o fuera de la vista), se corre la vista
  // para que quede centrado en la parte que se ve.
  function revelarNodo(id) {
    if (!esAngosto()) return
    const el = estado.elNodos.get(id)
    const nodo = nodoDe(flujoActual(), id)
    if (!el || !nodo) return
    const caja = D.lienzo.getBoundingClientRect()
    const techoHoja = D.inspector.classList.contains('abierta') ? window.innerHeight - D.inspector.offsetHeight : caja.bottom
    const altoVisible = Math.min(caja.height, techoHoja - caja.top)
    if (altoVisible < 60) return
    const ancho = ANCHO_NODO * estado.escala
    const alto = (el.offsetHeight || 80) * estado.escala
    const x = nodo.x * estado.escala + estado.panX
    const y = nodo.y * estado.escala + estado.panY
    const margen = 12
    const seVe = x >= margen && x + ancho <= caja.width - margen && y >= margen && y + alto <= altoVisible - margen
    if (seVe) return
    estado.panX = caja.width / 2 - (nodo.x * estado.escala + ancho / 2)
    estado.panY = Math.max(margen, altoVisible / 2 - alto / 2) - nodo.y * estado.escala
    aplicarVista()
  }

  function onPointerDown(e) {
    if (e.button !== 0) return
    const p = coordLienzo(e)
    estado.punteros.set(e.pointerId, p)
    try {
      D.lienzo.setPointerCapture(e.pointerId)
    } catch (err) {
      // sin captura, el gesto igual funciona mientras el dedo esté sobre el lienzo
    }
    if (estado.punteros.size >= 2) return iniciarPinza()
    if (estado.punteros.size > 2) return
    const activo = document.activeElement
    if (activo && activo !== document.body && D.inspector.contains(activo)) activo.blur()

    const objetivo = e.target
    if (objetivo.closest('.cnx-borrar')) return borrarSeleccion()
    const puerto = objetivo.closest('.puerto-salida')
    if (puerto) {
      const card = puerto.closest('.nodo')
      return iniciarConexion(card.dataset.nodo, puerto.dataset.salida, p)
    }
    const trazo = objetivo.closest('.cnx-hit')
    if (trazo) {
      return seleccionar({ tipo: 'cnx', desde: trazo.dataset.desde, salida: trazo.dataset.salida, hacia: trazo.dataset.hacia })
    }
    const card = objetivo.closest('.nodo')
    if (card) {
      const id = card.dataset.nodo
      seleccionar({ tipo: 'nodo', id })
      if (objetivo.closest('.nodo-cab')) iniciarArrastre(id, p)
      else revelarNodo(id)
      return
    }
    estado.gesto = { tipo: 'pan', inicio: p, pan0: { x: estado.panX, y: estado.panY }, movido: false }
    D.lienzo.classList.add('arrastrando')
  }

  function onPointerMove(e) {
    if (!estado.punteros.has(e.pointerId)) return
    const p = coordLienzo(e)
    estado.punteros.set(e.pointerId, p)
    const g = estado.gesto
    if (estado.punteros.size >= 2) {
      if (g && g.tipo === 'pinza') actualizarPinza()
      return
    }
    if (!g) return
    if (g.tipo === 'pan') {
      if (!g.movido && dist(p, g.inicio) <= 4) return
      g.movido = true
      estado.panX = g.pan0.x + (p.x - g.inicio.x)
      estado.panY = g.pan0.y + (p.y - g.inicio.y)
      return programar('gesto', actualizarGesto)
    }
    g.ultimo = p
    programar('gesto', actualizarGesto)
  }

  function onPointerUp(e) {
    if (!estado.punteros.has(e.pointerId)) return
    estado.punteros.delete(e.pointerId)
    const g = estado.gesto
    if (!g) return
    if (g.tipo === 'pinza') {
      if (estado.punteros.size < 2) estado.gesto = null
      return
    }
    estado.gesto = null
    if (e.type === 'pointercancel') {
      if (g.tipo === 'pan') D.lienzo.classList.remove('arrastrando')
      if (g.tipo === 'conexion') g.temp.remove()
      if (g.tipo === 'nodo') restaurarNodo(g)
      return
    }
    if (g.tipo === 'pan') {
      D.lienzo.classList.remove('arrastrando')
      if (!g.movido) seleccionar(null)
    } else if (g.tipo === 'nodo') {
      finArrastre(g)
    } else if (g.tipo === 'conexion') {
      finConexion(g, e)
    }
  }

  function iniciarPinza() {
    cancelarGesto()
    const [a, b] = Array.from(estado.punteros.values())
    estado.gesto = {
      tipo: 'pinza',
      d0: dist(a, b),
      e0: estado.escala,
      c0: puntoMedio(a, b),
      pan0: { x: estado.panX, y: estado.panY },
    }
  }

  function actualizarPinza() {
    const g = estado.gesto
    const [a, b] = Array.from(estado.punteros.values())
    const s = acotar((g.e0 * dist(a, b)) / Math.max(1, g.d0), ESCALA_MIN, ESCALA_MAX)
    const c = puntoMedio(a, b)
    const wx = (g.c0.x - g.pan0.x) / g.e0
    const wy = (g.c0.y - g.pan0.y) / g.e0
    estado.escala = s
    estado.panX = c.x - wx * s
    estado.panY = c.y - wy * s
    aplicarVista()
  }

  function iniciarArrastre(id, p) {
    const nodo = nodoDe(flujoActual(), id)
    if (!nodo) return
    estado.gesto = {
      tipo: 'nodo',
      id,
      origen: { x: nodo.x, y: nodo.y },
      inicioMundo: aMundo(p),
      antes: instantanea(),
      movido: false,
      ultimo: p,
    }
  }

  // Mueve la tarjeta y sus conexiones; no vuelve a dibujar nada más.
  function actualizarGesto() {
    const g = estado.gesto
    if (!g) return
    if (g.tipo === 'pan') return aplicarVista()
    if (g.tipo === 'nodo') {
      const nodo = nodoDe(flujoActual(), g.id)
      if (!nodo) return
      const m = aMundo(g.ultimo)
      const nx = alGrilla(g.origen.x + m.x - g.inicioMundo.x)
      const ny = alGrilla(g.origen.y + m.y - g.inicioMundo.y)
      if (nx === nodo.x && ny === nodo.y) return
      nodo.x = nx
      nodo.y = ny
      g.movido = true
      refrescarPosicion(g.id)
      return
    }
    if (g.tipo === 'conexion') {
      const f = flujoActual()
      const nodo = nodoDe(f, g.desde)
      if (!nodo) return
      const i = salidasDe(nodo.tipo).indexOf(g.salida)
      const m = aMundo(g.ultimo)
      g.temp.setAttribute('d', trazoBezier(nodo.x + ANCHO_NODO, nodo.y + puertoSalidaY(nodo, i), m.x, m.y))
    }
  }

  function refrescarPosicion(id) {
    const card = estado.elNodos.get(id)
    const nodo = nodoDe(flujoActual(), id)
    if (card && nodo) {
      card.style.left = nodo.x + 'px'
      card.style.top = nodo.y + 'px'
    }
    refrescarTrazosDeNodo(id)
  }

  function finArrastre(g) {
    if (!g.movido) return revelarNodo(g.id)
    empujarDeshacer(g.antes)
    actualizarSucio()
  }

  function restaurarNodo(g) {
    const nodo = nodoDe(flujoActual(), g.id)
    if (!nodo) return
    nodo.x = g.origen.x
    nodo.y = g.origen.y
    refrescarPosicion(g.id)
  }

  function cancelarGesto() {
    const g = estado.gesto
    estado.gesto = null
    if (!g) return
    if (g.tipo === 'conexion') g.temp.remove()
    if (g.tipo === 'nodo') restaurarNodo(g)
    if (g.tipo === 'pan') D.lienzo.classList.remove('arrastrando')
  }

  // Agrega un nodo con su centro en (cx, cy) del mundo. Lo usan la paleta (tocar) y el arrastre desde la paleta.
  function agregarNodo(tipo, cx, cy) {
    const f = flujoActual()
    if (!f) return avisar('Primero creá un flujo con Nuevo.', 'error')
    if (!tipoDe(tipo)) return
    if (f.nodos.length >= lim().nodos) return avisar(`Este flujo ya tiene ${lim().nodos} nodos (el máximo).`, 'error')
    registrar()
    let x = alGrilla(cx - ANCHO_NODO / 2)
    let y = alGrilla(cy - 40)
    // Busca un lugar libre cerca del centro: baja de a una fila y, si la columna
    // está llena, prueba la siguiente a la derecha.
    const pisa = (px, py) => f.nodos.some((n) => Math.abs(n.x - px) < ANCHO_NODO + 16 && Math.abs(n.y - py) < 96)
    const x0 = x
    const y0 = y
    for (let intento = 0; pisa(x, y) && intento < 60; intento++) {
      const columna = Math.floor((intento + 1) / 6)
      x = x0 + columna * (ANCHO_NODO + 40)
      y = y0 + ((intento + 1) % 6) * 110
    }
    const nodo = { id: nuevoId('n', new Set(f.nodos.map((n) => n.id))), tipo, x, y, datos: datosDefecto(estado.tipos, tipo) }
    f.nodos.push(nodo)
    renderLienzo()
    seleccionar({ tipo: 'nodo', id: nodo.id })
    revelarNodo(nodo.id)
    actualizarSucio()
  }

  function abrirPaleta() {
    D.paleta.classList.add('abierta')
    actualizarHoja()
  }
  function cerrarPaleta() {
    D.paleta.classList.remove('abierta')
    actualizarHoja()
  }

  function duplicarNodo(id) {
    const f = flujoActual()
    const orig = nodoDe(f, id)
    if (!orig) return
    if (f.nodos.length >= lim().nodos) return avisar(`Este flujo ya tiene ${lim().nodos} nodos (el máximo).`, 'error')
    registrar()
    const copia = { id: nuevoId('n', new Set(f.nodos.map((n) => n.id))), tipo: orig.tipo, x: orig.x + 30, y: orig.y + 30, datos: JSON.parse(JSON.stringify(orig.datos)) }
    f.nodos.push(copia)
    renderLienzo()
    seleccionar({ tipo: 'nodo', id: copia.id })
    revelarNodo(copia.id)
    actualizarSucio()
  }

  function borrarNodo(id) {
    const f = flujoActual()
    if (!nodoDe(f, id)) return
    registrar()
    f.nodos = f.nodos.filter((n) => n.id !== id)
    f.conexiones = f.conexiones.filter((c) => c.desde !== id && c.hacia !== id)
    estado.seleccion = null
    renderLienzo()
    renderInspector()
    actualizarHoja()
    actualizarSucio()
  }

  // ================= conexiones =================

  function claveCnx(c) {
    return c.desde + '|' + c.salida + '|' + c.hacia
  }

  function esLaCnx(sel, c) {
    return !!sel && sel.tipo === 'cnx' && sel.desde === c.desde && sel.salida === c.salida && sel.hacia === c.hacia
  }

  function trazoBezier(x1, y1, x2, y2) {
    const k = Math.max(50, Math.abs(x2 - x1) / 2)
    return `M${x1} ${y1} C${x1 + k} ${y1} ${x2 - k} ${y2} ${x2} ${y2}`
  }

  // Puntos de salida y entrada de una conexión, en coordenadas del mundo. porId es opcional (acelera).
  function geometriaCnx(f, c, porId) {
    const a = porId ? porId.get(c.desde) : nodoDe(f, c.desde)
    const b = porId ? porId.get(c.hacia) : nodoDe(f, c.hacia)
    if (!a || !b) return null
    const i = salidasDe(a.tipo).indexOf(c.salida)
    if (i < 0) return null
    return { x1: a.x + ANCHO_NODO, y1: a.y + puertoSalidaY(a, i), x2: b.x, y2: b.y + puertoEntradaY(b) }
  }

  function refrescarTrazo(c, porId) {
    const entrada = estado.elCnx.get(claveCnx(c))
    const g = geometriaCnx(flujoActual(), c, porId)
    if (!entrada || !g) return
    const d = trazoBezier(g.x1, g.y1, g.x2, g.y2)
    entrada.hit.setAttribute('d', d)
    entrada.vis.setAttribute('d', d)
  }

  function refrescarTrazosDeNodo(id) {
    const f = flujoActual()
    if (!f) return
    const porId = new Map(f.nodos.map((n) => [n.id, n]))
    for (const c of f.conexiones) {
      if (c.desde === id || c.hacia === id) refrescarTrazo(c, porId)
    }
    renderBotonCnx()
  }

  function renderConexiones() {
    const f = flujoActual()
    D.svg.replaceChildren()
    estado.elCnx = new Map()
    if (f) {
      const porId = new Map(f.nodos.map((n) => [n.id, n]))
      for (const c of f.conexiones) {
        const grupo = svgEl('g', 'cnx-grupo')
        const hit = svgEl('path', 'cnx-hit')
        hit.dataset.desde = c.desde
        hit.dataset.salida = c.salida
        hit.dataset.hacia = c.hacia
        const vis = svgEl('path', 'cnx-vis ' + (CLASE_SALIDA[c.salida] || 'cnx-cian'))
        grupo.append(hit, vis)
        D.svg.append(grupo)
        estado.elCnx.set(claveCnx(c), { grupo, hit, vis, c })
        refrescarTrazo(c, porId)
        grupo.classList.toggle('seleccionada', esLaCnx(estado.seleccion, c))
      }
    }
    renderBotonCnx()
  }

  // El botón ✕ de la conexión elegida, en su punto medio.
  function renderBotonCnx() {
    D.mundo.querySelector('.cnx-borrar')?.remove()
    const s = estado.seleccion
    if (!s || s.tipo !== 'cnx') return
    const f = flujoActual()
    const c = f ? f.conexiones.find((x) => esLaCnx(s, x)) : null
    const g = c ? geometriaCnx(f, c) : null
    if (!g) return
    const b = el('button', 'cnx-borrar', '✕')
    b.type = 'button'
    b.title = 'Borrar conexión'
    b.setAttribute('aria-label', 'Borrar conexión')
    const m = puntoMedio({ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 })
    b.style.left = m.x + 'px'
    b.style.top = m.y + 'px'
    D.mundo.append(b)
  }

  function iniciarConexion(desde, salida, p) {
    const temp = svgEl('path', 'cnx-temp')
    D.svg.append(temp)
    estado.gesto = { tipo: 'conexion', desde, salida, temp, ultimo: p }
    programar('gesto', actualizarGesto)
  }

  // Al soltar: si cayó sobre un nodo (en cualquier parte de su tarjeta), se crea la conexión.
  function finConexion(g, e) {
    g.temp.remove()
    const bajo = document.elementFromPoint(e.clientX, e.clientY)
    const card = bajo ? bajo.closest('.nodo') : null
    if (!card) return
    crearConexion(g.desde, g.salida, card.dataset.nodo)
  }

  function crearConexion(desde, salida, hacia) {
    const f = flujoActual()
    if (!f) return
    if (desde === hacia) return avisar('Un nodo no se conecta consigo mismo.', 'error')
    const destino = nodoDe(f, hacia)
    if (!destino) return
    if (esDisparador(destino.tipo)) {
      return avisar('Los disparadores no tienen entrada.', 'error')
    }
    if (f.conexiones.some((c) => c.desde === desde && c.salida === salida && c.hacia === hacia)) {
      return avisar('Ya están conectados así.', 'error')
    }
    if (f.conexiones.length >= lim().conexiones) {
      return avisar(`Este flujo ya tiene ${lim().conexiones} conexiones (el máximo).`, 'error')
    }
    registrar()
    f.conexiones.push({ desde, salida, hacia })
    renderConexiones()
    actualizarEstadosNodos()
    actualizarSucio()
  }

  function borrarConexion(c) {
    const f = flujoActual()
    if (!f) return
    registrar()
    f.conexiones = f.conexiones.filter((x) => !(x.desde === c.desde && x.salida === c.salida && x.hacia === c.hacia))
    estado.seleccion = null
    renderConexiones()
    actualizarEstadosNodos()
    renderInspector()
    actualizarHoja()
    actualizarSucio()
  }

  // ================= selección =================

  function seleccionar(sel) {
    estado.seleccion = sel
    if (!sel) estado.hojaForzada = false
    actualizarEstadosNodos()
    const f = flujoActual()
    for (const e of estado.elCnx.values()) e.grupo.classList.toggle('seleccionada', esLaCnx(sel, e.c))
    renderBotonCnx()
    renderInspector()
    actualizarHoja()
    if (sel && sel.tipo === 'nodo' && f && estado.elNodos.has(sel.id)) {
      estado.elNodos.get(sel.id).focus({ preventScroll: true })
    }
  }

  function borrarSeleccion() {
    const s = estado.seleccion
    if (!s) return
    if (s.tipo === 'nodo') borrarNodo(s.id)
    else borrarConexion(s)
  }

  // ================= inspector =================

  function renderInspector() {
    const cuerpo = D.inspectorCuerpo
    cuerpo.replaceChildren()
    estado.ultimoCampo = null
    const f = flujoActual()
    const s = estado.seleccion
    if (!f) {
      D.tituloInspector.textContent = 'Sin flujos'
      cuerpo.append(el('p', 'ayuda', 'Creá un flujo con Nuevo para empezar.'))
      return
    }
    if (s && s.tipo === 'nodo') {
      const nodo = nodoDe(f, s.id)
      if (nodo) return formularioNodo(f, nodo, cuerpo)
    }
    if (s && s.tipo === 'cnx') return vistaConexion(f, s, cuerpo)
    ajustesFlujo(f, cuerpo)
  }

  function formularioNodo(f, nodo, cuerpo) {
    const def = tipoDe(nodo.tipo)
    D.tituloInspector.textContent = def.nombre
    cuerpo.append(el('p', 'ayuda', def.descripcion))
    if (def.ayuda) cuerpo.append(el('p', 'ayuda', def.ayuda))
    const form = el('div', 'form-nodo')
    for (const campo of def.campos) form.append(crearCampo(f, nodo, campo))
    if (!def.campos.length) form.append(el('p', 'ayuda', 'Este nodo no tiene nada para configurar.'))
    cuerpo.append(form)
    const vars = el('div', 'bloque-variables')
    vars.id = 'variables'
    cuerpo.append(vars)
    renderVariables()
    const acciones = el('div', 'acciones-nodo')
    const dup = el('button', 'btn', 'Duplicar nodo')
    dup.type = 'button'
    dup.addEventListener('click', () => duplicarNodo(nodo.id))
    const borrar = el('button', 'btn btn-peligro', 'Borrar nodo')
    borrar.type = 'button'
    borrar.addEventListener('click', () => borrarNodo(nodo.id))
    acciones.append(dup, borrar)
    cuerpo.append(acciones)
  }

  function crearCampo(f, nodo, campo) {
    const valor = valorCampo(nodo, campo)
    const envoltura = el('label', 'campo')
    let control

    if (campo.tipo === 'booleano') {
      envoltura.classList.add('campo-switch')
      control = el('input')
      control.type = 'checkbox'
      control.checked = !!valor
      control.addEventListener('change', () => cambiarCampo(f, nodo, campo, control.checked, false))
      envoltura.append(control, el('span', 'pista'), el('span', 'campo-etiqueta', campo.etiqueta))
    } else {
      envoltura.append(el('span', 'campo-etiqueta', campo.etiqueta))
      switch (campo.tipo) {
        case 'textoLargo':
          control = el('textarea')
          control.rows = 3
          control.maxLength = campo.max || lim().textoLargo
          break
        case 'codigo':
          control = el('textarea', 'codigo')
          control.rows = 10
          control.maxLength = lim().codigo
          control.spellcheck = false
          control.setAttribute('autocapitalize', 'off')
          control.addEventListener('keydown', (e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              insertarEnCampo(control, '  ')
            }
          })
          break
        case 'numero':
          control = el('input')
          control.type = 'number'
          control.min = campo.min ?? ''
          control.max = campo.max ?? ''
          control.step = 'any'
          break
        case 'opcion':
          control = el('select')
          for (const [clave, etiqueta] of Object.entries(campo.opciones || {})) {
            const o = el('option', '', etiqueta)
            o.value = clave
            control.append(o)
          }
          break
        case 'hora':
          control = el('input')
          control.type = 'time'
          break
        case 'comando': {
          const caja = el('div', 'entrada-comando')
          control = el('input')
          control.type = 'text'
          control.maxLength = 30
          control.setAttribute('autocapitalize', 'off')
          caja.append(el('span', 'prefijo', '/'), control)
          envoltura.append(caja)
          break
        }
        default:
          control = el('input')
          control.type = 'text'
          control.maxLength = campo.max || lim().textoCorto
          if (campo.clave === 'chat') control.setAttribute('list', 'datalistGrupos')
      }
      if (campo.tipo !== 'comando') envoltura.append(control)
      if (campo.tipo === 'opcion' || campo.tipo === 'hora') {
        control.value = String(valor)
        control.addEventListener('change', () => cambiarCampo(f, nodo, campo, leerCampo(campo, control), false))
      } else if (campo.tipo === 'numero') {
        control.value = String(valor)
        control.addEventListener('input', () => cambiarCampo(f, nodo, campo, leerCampo(campo, control), true))
      } else {
        control.value = String(valor ?? '')
        control.addEventListener('input', () => cambiarCampo(f, nodo, campo, leerCampo(campo, control), true))
        control.addEventListener('focus', () => {
          estado.ultimoCampo = control
        })
      }
    }
    if (campo.ayuda) envoltura.append(el('small', 'ayuda', campo.ayuda))
    return envoltura
  }

  function leerCampo(campo, control) {
    switch (campo.tipo) {
      case 'numero': {
        const n = Number(control.value)
        return control.value.trim() !== '' && Number.isFinite(n) ? n : campo.defecto
      }
      case 'booleano':
        return control.checked
      case 'hora':
        return control.value ? control.value.slice(0, 5) : campo.defecto
      case 'comando':
        return control.value.trim().replace(/^[/!.]+/, '').toLowerCase()
      default:
        return control.value
    }
  }

  // Un cambio en un campo del nodo: actualiza el dato, redibuja esa tarjeta y deja un paso de deshacer.
  function cambiarCampo(f, nodo, campo, valor, tipeo) {
    if (tipeo) registrarTipeo('n:' + nodo.id + ':' + campo.clave)
    else registrar()
    nodo.datos[campo.clave] = valor
    refrescarNodo(nodo.id)
    renderVariables()
    actualizarSucio()
  }

  // Inserta un texto en la posición del cursor de un campo y avisa como si lo hubiera escrito la persona.
  function insertarEnCampo(campo, texto) {
    const ini = campo.selectionStart ?? campo.value.length
    const fin = campo.selectionEnd ?? ini
    campo.value = campo.value.slice(0, ini) + texto + campo.value.slice(fin)
    const pos = ini + texto.length
    campo.focus()
    campo.setSelectionRange(pos, pos)
    campo.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function insertarVariable(nombre) {
    const campo = estado.ultimoCampo
    if (!campo || !campo.isConnected) return avisar('Tocá primero un campo de texto del nodo.', 'error')
    insertarEnCampo(campo, '{' + nombre + '}')
  }

  // Variables del sistema y las que producen los nodos de este flujo.
  function variablesDisponibles(f) {
    const nombres = new Map()
    const agregar = (n) => {
      if (typeof n === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(n.trim()) && !nombres.has(n.trim())) {
        nombres.set(n.trim(), 'flujo')
      }
    }
    for (const clave of Object.keys(estado.tipos.variables)) nombres.set(clave, estado.tipos.variables[clave])
    for (const n of f.nodos) {
      const d = n.datos || {}
      if (n.tipo === 'logica.variable' || n.tipo === 'logica.contador') agregar(d.nombre)
      if (n.tipo === 'accion.mica' || n.tipo === 'accion.http') agregar(d.variable)
      if (n.tipo === 'logica.codigo' && typeof d.codigo === 'string') {
        const m = /return\s*\{([^}]*)\}/.exec(d.codigo)
        if (m) for (const parte of m[1].split(',')) agregar(parte.split(':')[0])
      }
    }
    return nombres
  }

  function renderVariables() {
    const cont = $('#variables')
    if (!cont) return
    cont.replaceChildren()
    const f = flujoActual()
    if (!f) return
    cont.append(el('h3', 'subtitulo', 'Variables (tocá para insertar)'))
    const chips = el('div', 'chips')
    for (const [nombre, descripcion] of variablesDisponibles(f)) {
      const b = el('button', 'chip', '{' + nombre + '}')
      b.type = 'button'
      b.title = descripcion
      b.addEventListener('click', () => insertarVariable(nombre))
      chips.append(b)
    }
    cont.append(chips)
    if (!estado.ultimoCampo) cont.append(el('p', 'ayuda', 'Tocá un campo de texto y después una variable.'))
  }

  function ajustesFlujo(f, cuerpo) {
    D.tituloInspector.textContent = 'Ajustes del flujo'
    const campoNombre = el('label', 'campo')
    campoNombre.append(el('span', 'campo-etiqueta', 'Nombre'))
    const inNombre = el('input')
    inNombre.type = 'text'
    inNombre.maxLength = 60
    inNombre.value = f.nombre
    inNombre.addEventListener('input', () => {
      registrarTipeo('flujo:nombre')
      f.nombre = inNombre.value
      renderSelector()
      actualizarSucio()
    })
    campoNombre.append(inNombre)

    const campoDesc = el('label', 'campo')
    campoDesc.append(el('span', 'campo-etiqueta', 'Descripción'))
    const inDesc = el('textarea')
    inDesc.rows = 3
    inDesc.maxLength = 300
    inDesc.value = f.descripcion || ''
    inDesc.addEventListener('input', () => {
      registrarTipeo('flujo:descripcion')
      f.descripcion = inDesc.value
      actualizarSucio()
    })
    campoDesc.append(inDesc)

    const sw = el('label', 'campo campo-switch')
    const check = el('input')
    check.type = 'checkbox'
    check.checked = f.activo
    check.addEventListener('change', () => {
      registrar()
      f.activo = check.checked
      renderSelector()
      actualizarSucio()
    })
    sw.append(check, el('span', 'pista'), el('span', 'campo-etiqueta', 'Activo (el bot lo usa)'))

    const cuentas = el('p', 'ayuda', `Nodos: ${f.nodos.length} de ${lim().nodos} · Conexiones: ${f.conexiones.length} de ${lim().conexiones}`)
    const atajos = el('div', 'atajos')
    atajos.append(el('h3', 'subtitulo', 'Atajos de teclado'))
    atajos.append(
      el('p', 'ayuda', 'Ctrl+S guarda · Ctrl+Z deshace · Ctrl+Y o Ctrl+Shift+Z rehacen · Supr borra el nodo o la conexión elegida · Esc cierra ventanas.'),
    )
    cuerpo.append(campoNombre, campoDesc, sw, cuentas, atajos)
  }

  function vistaConexion(f, s, cuerpo) {
    D.tituloInspector.textContent = 'Conexión'
    const a = nodoDe(f, s.desde)
    const b = nodoDe(f, s.hacia)
    cuerpo.append(el('p', '', `${a ? nombreTipo(a.tipo) : '?'} → ${b ? nombreTipo(b.tipo) : '?'}`))
    cuerpo.append(el('p', 'ayuda', `Sale por la salida «${ETIQUETA_SALIDA[s.salida] || s.salida}».`))
    const borrar = el('button', 'btn btn-peligro', 'Borrar conexión')
    borrar.type = 'button'
    borrar.addEventListener('click', () => borrarSeleccion())
    cuerpo.append(borrar)
  }

  // ================= deshacer / rehacer =================

  function instantanea() {
    return JSON.stringify({ flujos: estado.flujos, flujoId: estado.flujoId })
  }

  function empujarDeshacer(texto) {
    estado.deshacer.push(texto)
    if (estado.deshacer.length > MAX_DESHACER) estado.deshacer.shift()
    estado.rehacer = []
  }

  // Antes de cada cambio: guarda cómo estaba. Cambios seguidos de texto se agrupan en uno solo.
  function registrar() {
    empujarDeshacer(instantanea())
    estado.tipeo.clave = null
  }

  function registrarTipeo(clave) {
    clearTimeout(estado.tipeo.timer)
    if (estado.tipeo.clave !== clave) {
      registrar()
      estado.tipeo.clave = clave
    }
    estado.tipeo.timer = setTimeout(() => {
      estado.tipeo.clave = null
    }, 600)
  }

  function deshacer() {
    if (!estado.deshacer.length) return
    estado.rehacer.push(instantanea())
    aplicarInstantanea(estado.deshacer.pop())
  }

  function rehacer() {
    if (!estado.rehacer.length) return
    estado.deshacer.push(instantanea())
    aplicarInstantanea(estado.rehacer.pop())
  }

  function aplicarInstantanea(texto) {
    const s = JSON.parse(texto)
    estado.flujos = s.flujos
    estado.flujoId = s.flujoId
    if (!flujoActual()) estado.flujoId = estado.flujos.length ? estado.flujos[0].id : null
    estado.tipeo.clave = null
    estado.seleccion = null
    renderTodo()
  }

  // ================= flujos: nuevo, duplicar, borrar, cambiar =================

  function cambiarFlujo(id) {
    estado.flujoId = id
    estado.seleccion = null
    estado.hojaForzada = false
    renderLienzo()
    renderInspector()
    actualizarHoja()
    encajar()
    actualizarSucio()
  }

  function nuevoFlujo() {
    if (estado.flujos.length >= lim().flujos) return avisar(`Ya tenés ${lim().flujos} flujos (el máximo).`, 'error')
    registrar()
    const ids = new Set(estado.flujos.map((f) => f.id))
    const f = { id: nuevoId('f', ids), nombre: 'Flujo nuevo', descripcion: '', activo: false, nodos: [], conexiones: [] }
    estado.flujos.push(f)
    estado.flujoId = f.id
    estado.seleccion = null
    renderTodo()
    encajar()
  }

  function duplicarFlujo() {
    const f = flujoActual()
    if (!f) return
    if (estado.flujos.length >= lim().flujos) return avisar(`Ya tenés ${lim().flujos} flujos (el máximo).`, 'error')
    registrar()
    const copia = JSON.parse(JSON.stringify(f))
    const ids = new Set(estado.flujos.map((x) => x.id))
    copia.id = nuevoId('f', ids)
    copia.nombre = (f.nombre || 'Flujo') + ' (copia)'
    copia.activo = false
    const mapa = new Map()
    const idsNodo = new Set()
    for (const n of copia.nodos) {
      const nuevo = nuevoId('n', idsNodo)
      mapa.set(n.id, nuevo)
      n.id = nuevo
    }
    for (const c of copia.conexiones) {
      c.desde = mapa.get(c.desde)
      c.hacia = mapa.get(c.hacia)
    }
    estado.flujos.push(copia)
    estado.flujoId = copia.id
    estado.seleccion = null
    renderTodo()
    encajar()
  }

  function borrarFlujo() {
    const f = flujoActual()
    if (!f) return
    if (!window.confirm(`¿Borrar el flujo «${f.nombre}»? Podés deshacerlo con Deshacer hasta que guardes.`)) return
    registrar()
    estado.flujos = estado.flujos.filter((x) => x.id !== f.id)
    estado.flujoId = estado.flujos.length ? estado.flujos[0].id : null
    estado.seleccion = null
    renderTodo()
    encajar()
  }

  // ================= Probar =================

  function abrirProbar() {
    const f = flujoActual()
    if (!f) return
    const primer = f.nodos.find((n) => n.tipo === 'disparador.comando')
    const defecto = primer ? '/' + (primer.datos.nombre || 'hola') + ' algo' : 'hola'
    const cuerpo = el('div', 'probar')

    const inTexto = el('input')
    inTexto.type = 'text'
    inTexto.value = defecto
    inTexto.maxLength = 500
    const inGrupo = el('input')
    inGrupo.type = 'checkbox'
    const selNivel = crearSelect([['todos', 'Cualquiera'], ['admin', 'Administrador'], ['dueno', 'El dueño']])
    const selMedio = crearSelect([['', 'Nada'], ['imagen', 'Foto'], ['video', 'Video'], ['sticker', 'Sticker'], ['audio', 'Audio']])
    const boton = el('button', 'btn btn-primario', 'Probar')
    boton.type = 'button'
    const area = el('div', 'resultado-prueba')
    area.setAttribute('aria-live', 'polite')

    cuerpo.append(
      campoSimple('Mensaje de prueba', inTexto),
      (() => {
        const l = el('label', 'campo campo-switch')
        l.append(inGrupo, el('span', 'pista'), el('span', 'campo-etiqueta', 'Es un grupo'))
        return l
      })(),
      campoSimple('Quién escribe', selNivel),
      campoSimple('Trae', selMedio),
      boton,
      area,
    )
    boton.addEventListener('click', async () => {
      const actual = flujoActual()
      if (!actual) return
      boton.disabled = true
      area.replaceChildren(el('p', 'ayuda', 'Probando…'))
      try {
        const r = await api('POST', '/flujos/probar', {
          flujo: actual,
          evento: { texto: inTexto.value, esGrupo: inGrupo.checked, nivel: selNivel.value, medio: selMedio.value },
        })
        mostrarResultadoPrueba(area, r)
        resaltarPasos(r.pasos || [])
      } catch (err) {
        if (err.apagado) return mostrarApagado()
        if (err.estado === 401) return mostrarAviso(MSG_TOKEN)
        area.replaceChildren(el('p', 'error-prueba', err.message || MSG_RED))
      } finally {
        boton.disabled = false
      }
    })
    abrirDialogo('Probar el flujo', cuerpo)
  }

  function crearSelect(opciones) {
    const s = el('select')
    for (const [v, t] of opciones) {
      const o = el('option', '', t)
      o.value = v
      s.append(o)
    }
    return s
  }

  function campoSimple(etiqueta, control) {
    const l = el('label', 'campo')
    l.append(el('span', 'campo-etiqueta', etiqueta), control)
    return l
  }

  function mostrarResultadoPrueba(area, r) {
    area.replaceChildren()
    if (r.aviso) area.append(el('p', 'aviso-prueba', String(r.aviso)))
    if (r.error) {
      const texto = typeof r.error === 'string' ? r.error : r.error.mensaje || 'Hubo un error.'
      area.append(el('p', 'error-prueba', texto))
    }
    const pasos = Array.isArray(r.pasos) ? r.pasos : []
    if (!pasos.length) {
      area.append(el('p', 'ayuda', 'Ningún nodo se ejecutó con ese mensaje.'))
    } else {
      area.append(el('h3', 'subtitulo', 'Pasos'))
      const ol = el('ol', 'pasos')
      for (const paso of pasos) {
        const partes = [nombreTipo(paso.tipo)]
        if (paso.salida) partes.push(ETIQUETA_SALIDA[paso.salida] || paso.salida)
        if (paso.nota) partes.push(String(paso.nota))
        if (typeof paso.ms === 'number') partes.push(paso.ms + ' ms')
        ol.append(el('li', '', partes.join(' — ')))
      }
      area.append(ol)
    }
    const salidas = Array.isArray(r.salidas) ? r.salidas : []
    if (salidas.length) {
      area.append(el('h3', 'subtitulo', 'Respuestas'))
      const lista = el('div', 'burbujas')
      for (const s of salidas) {
        if (s.tipo === 'responder' || s.tipo === 'enviar') {
          const b = el('div', 'burbuja', String(s.texto || ''))
          if (s.tipo === 'enviar' && s.chat) b.append(el('small', 'destino', 'Para: ' + s.chat))
          lista.append(b)
        } else if (s.tipo === 'reaccionar') {
          lista.append(el('div', 'burbuja burbuja-reaccion', String(s.texto || '')))
        } else {
          lista.append(el('div', 'linea-sistema', `${s.tipo}: ${s.texto || ''}`))
        }
      }
      area.append(lista)
    }
    if (r.variables && Object.keys(r.variables).length) {
      const txt = Object.keys(r.variables).map((k) => `${k} = ${String(r.variables[k])}`).join(' · ')
      area.append(el('p', 'ayuda', 'Variables: ' + txt))
    }
  }

  // Marca los nodos que se ejecutaron (con su número de paso) durante 6 segundos.
  function resaltarPasos(pasos) {
    clearTimeout(estado.timerResaltado)
    const viejos = Array.from(estado.resaltados.keys())
    estado.resaltados = new Map()
    pasos.forEach((p, i) => {
      if (p && p.nodo) estado.resaltados.set(p.nodo, i + 1)
    })
    refrescarResaltados(viejos.concat(Array.from(estado.resaltados.keys())))
    estado.timerResaltado = setTimeout(() => {
      const ids = Array.from(estado.resaltados.keys())
      estado.resaltados = new Map()
      refrescarResaltados(ids)
    }, 6000)
  }

  function refrescarResaltados(ids) {
    const f = flujoActual()
    if (!f) return
    const entrantes = new Set(f.conexiones.map((c) => c.hacia))
    for (const id of new Set(ids)) {
      const card = estado.elNodos.get(id)
      const nodo = nodoDe(f, id)
      if (card && nodo) aplicarEstadoNodo(card, nodo, f, entrantes)
    }
  }

  // ================= exportar / importar =================

  function abrirExportar() {
    if (!estado.flujos.length) return avisar('No hay flujos para exportar.', 'error')
    const cuerpo = el('div', 'lista-dialogo')
    const b1 = el('button', 'btn btn-primario', 'Este flujo')
    b1.type = 'button'
    b1.disabled = !flujoActual()
    b1.addEventListener('click', () => {
      cerrarDialogo()
      exportar('este')
    })
    const b2 = el('button', 'btn', 'Todos los flujos')
    b2.type = 'button'
    b2.addEventListener('click', () => {
      cerrarDialogo()
      exportar('todos')
    })
    cuerpo.append(el('p', 'ayuda', 'Se baja un archivo .json que después podés importar acá o en otra boticaria.'), b1, b2)
    abrirDialogo('Exportar', cuerpo)
  }

  function exportar(alcance) {
    const f = flujoActual()
    const lista = alcance === 'todos' ? estado.flujos : f ? [f] : []
    if (!lista.length) return avisar('No hay nada para exportar.', 'error')
    const datos = {
      formato: 'boticaria-flujos',
      version: 1,
      exportado: new Date().toISOString(),
      flujos: JSON.parse(JSON.stringify(lista)),
    }
    const nombre = alcance === 'todos' ? 'flujos-boticaria.json' : `flujo-${slugificar(f.nombre)}.json`
    descargar(new Blob([JSON.stringify(datos, null, 2)], { type: 'application/json' }), nombre)
    avisar('Listo, se descargó el archivo.')
  }

  function leerArchivoImportar(archivo) {
    if (!archivo) return
    if (archivo.size > MAX_ARCHIVO) return avisar('Ese archivo pesa más de 2 MB.', 'error')
    const lector = new FileReader()
    lector.onload = () => importarTexto(String(lector.result || ''))
    lector.onerror = () => avisar('No se pudo leer el archivo.', 'error')
    lector.readAsText(archivo)
  }

  function importarTexto(texto) {
    let datos
    try {
      datos = JSON.parse(texto)
    } catch (e) {
      return avisar('Ese archivo no es JSON válido.', 'error')
    }
    let lista
    if (datos && datos.formato === 'boticaria-flujos' && Array.isArray(datos.flujos)) lista = datos.flujos
    else if (Array.isArray(datos)) lista = datos
    else if (datos && typeof datos === 'object' && Array.isArray(datos.nodos)) lista = [datos]
    else return avisar('Ese archivo no tiene flujos de la boticaria.', 'error')
    lista = lista.filter((x) => x && typeof x === 'object' && !Array.isArray(x))
    if (!lista.length) return avisar('Ese archivo no tiene flujos.', 'error')
    if (estado.flujos.length + lista.length > lim().flujos) {
      return avisar(`Con estos flujos pasarías de ${lim().flujos} (el máximo). Borrá alguno antes.`, 'error')
    }
    registrar()
    const ids = new Set(estado.flujos.map((f) => f.id))
    const nombres = new Set(estado.flujos.map((f) => String(f.nombre || '').toLowerCase()))
    const importados = []
    let quitados = 0
    for (const origen of lista) {
      const r = importarUno(origen, ids, nombres)
      quitados += r.quitados
      importados.push(r.flujo)
    }
    estado.flujos = estado.flujos.concat(importados)
    estado.flujoId = importados[0].id
    estado.seleccion = null
    renderTodo()
    encajar()
    const n = importados.length
    avisar(n === 1 ? 'Importado 1 flujo. Revisalo y guardá.' : `Importados ${n} flujos. Revisalos y guardá.`)
    if (quitados) avisar(`Se sacaron ${quitados} nodos de tipos que este panel no conoce.`, 'error')
  }

  // Copia un flujo importado: ids nuevos si chocan, nombre con «(importado)» si ya existe, apagado.
  function importarUno(origen, ids, nombres) {
    const copia = JSON.parse(JSON.stringify(origen))
    const id = typeof copia.id === 'string' && ID_VALIDO.test(copia.id) && !ids.has(copia.id) ? copia.id : nuevoId('f', ids)
    ids.add(id)
    let nombre = typeof copia.nombre === 'string' && copia.nombre.trim() ? copia.nombre.trim().slice(0, 60) : 'Flujo importado'
    if (nombres.has(nombre.toLowerCase())) nombre = nombre.slice(0, 60 - 13) + ' (importado)'
    nombres.add(nombre.toLowerCase())

    let quitados = 0
    const mapa = new Map()
    const idsNodo = new Set()
    const nodos = []
    for (const n of Array.isArray(copia.nodos) ? copia.nodos : []) {
      if (!n || typeof n !== 'object') continue
      if (!tipoDe(n.tipo)) {
        quitados++
        continue
      }
      if (nodos.length >= lim().nodos) {
        quitados++
        continue
      }
      const nid = typeof n.id === 'string' && ID_VALIDO.test(n.id) && !idsNodo.has(n.id) ? n.id : nuevoId('n', idsNodo)
      idsNodo.add(nid)
      if (typeof n.id === 'string' && !mapa.has(n.id)) mapa.set(n.id, nid)
      const datos = Object.assign(datosDefecto(estado.tipos, n.tipo), n.datos && typeof n.datos === 'object' ? n.datos : {})
      nodos.push({ id: nid, tipo: n.tipo, x: Number(n.x) || 0, y: Number(n.y) || 0, datos })
    }
    const porId = new Map(nodos.map((n) => [n.id, n]))
    const conexiones = []
    for (const c of Array.isArray(copia.conexiones) ? copia.conexiones : []) {
      if (!c || typeof c !== 'object') continue
      const desde = mapa.get(c.desde)
      const hacia = mapa.get(c.hacia)
      if (!desde || !hacia) continue
      const origenNodo = porId.get(desde)
      if (!origenNodo || !salidasDe(origenNodo.tipo).includes(c.salida)) continue
      conexiones.push({ desde, salida: c.salida, hacia })
    }
    const flujo = {
      id,
      nombre,
      descripcion: typeof copia.descripcion === 'string' ? copia.descripcion.slice(0, 300) : '',
      activo: false,
      nodos,
      conexiones,
    }
    return { flujo, quitados }
  }

  // ================= ejemplos =================

  function fabricaEjemplo(tipos) {
    const nodos = []
    const conexiones = []
    const ids = new Set()
    return {
      nodos,
      conexiones,
      nodo(tipo, x, y, datos = {}) {
        const n = { id: nuevoId('n', ids), tipo, x, y, datos: { ...datosDefecto(tipos, tipo), ...datos } }
        nodos.push(n)
        return n.id
      },
      conectar(desde, salida, hacia) {
        conexiones.push({ desde, salida, hacia })
      },
    }
  }

  const EJEMPLOS = [
    {
      nombre: 'Saludo con contador',
      descripcion: 'Saluda con /hola y cuenta cuántas veces saludó la persona.',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'hola' })
        const c = f.nodo('logica.contador', 260, 0, { nombre: 'saludos', operacion: 'sumar', cantidad: 1, alcance: 'persona' })
        const q = f.nodo('condicion.numero', 520, 0, { a: '{saludos}', operador: 'mayor', b: '3' })
        const si = f.nodo('accion.responder', 780, -70, { texto: '¡Ya me saludaste {saludos} veces, {autor}! 😅' })
        const no = f.nodo('accion.responder', 780, 70, { texto: '¡Hola, {autor}! 👋' })
        f.conectar(t, 'siguiente', c)
        f.conectar(c, 'siguiente', q)
        f.conectar(q, 'si', si)
        f.conectar(q, 'no', no)
      },
    },
    {
      nombre: 'Pregunta a la IA',
      descripcion: 'Con /pregunta, le pregunta a Mica y responde con lo que contesta.',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'pregunta' })
        const q = f.nodo('condicion.texto', 260, 0, { valor: '{args}', operador: 'vacio' })
        const si = f.nodo('accion.responder', 520, -70, { texto: 'Escribí tu pregunta después de /pregunta' })
        const re = f.nodo('accion.reaccionar', 520, 70, { emoji: '🤔' })
        const mi = f.nodo('accion.mica', 780, 70, { pregunta: 'Respondé corto y con buena onda: {args}', variable: 'respuesta' })
        const ok = f.nodo('accion.responder', 1040, 0, { texto: '{respuesta}' })
        const err = f.nodo('accion.responder', 1040, 140, { texto: 'Mica no pudo contestar ahora.' })
        f.conectar(t, 'siguiente', q)
        f.conectar(q, 'si', si)
        f.conectar(q, 'no', re)
        f.conectar(re, 'siguiente', mi)
        f.conectar(mi, 'ok', ok)
        f.conectar(mi, 'error', err)
      },
    },
    {
      nombre: 'Frase del día',
      descripcion: 'Todos los días a las 09:00 trae una frase de internet y la manda al chat elegido.',
      armar(f) {
        const t = f.nodo('disparador.horario', 0, 0, { hora: '09:00', dias: 'todos', chat: '' })
        const h = f.nodo('accion.http', 260, 0, { metodo: 'GET', url: 'https://api.github.com/zen', variable: 'frase' })
        const ok = f.nodo('accion.responder', 520, -70, { texto: 'Frase del día: {frase}' })
        const err = f.nodo('accion.registro', 520, 70, { texto: 'No se pudo traer la frase: {error}' })
        f.conectar(t, 'siguiente', h)
        f.conectar(h, 'ok', ok)
        f.conectar(h, 'error', err)
      },
    },
    {
      nombre: 'Contar palabras con código',
      descripcion: 'Cuando alguien escribe «contame», cuenta las palabras del mensaje con un poco de código.',
      armar(f) {
        const t = f.nodo('disparador.palabra', 0, 0, { palabras: 'contame', modo: 'contiene' })
        const c = f.nodo('logica.codigo', 260, 0, {
          codigo: 'const palabras = vars.texto.trim().split(/\\s+/).length\nreturn { palabras }',
        })
        const ok = f.nodo('accion.responder', 520, -70, { texto: 'Tu mensaje tiene {palabras} palabras.' })
        const err = f.nodo('accion.responder', 520, 70, { texto: 'Falló el código: {error}' })
        f.conectar(t, 'siguiente', c)
        f.conectar(c, 'ok', ok)
        f.conectar(c, 'error', err)
      },
    },
    {
      nombre: 'Bajar videos',
      descripcion: 'Con /bajar y un enlace, baja el video y lo manda al chat.',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'bajar' })
        const x = f.nodo('logica.extraer', 260, 0, { texto: '{args}', buscar: 'enlace' })
        const re = f.nodo('accion.reaccionar', 520, -70, { emoji: '⏳' })
        const d = f.nodo('avanzado.descargar', 780, -70, { enlace: '{args}', entregar: 'video', calidad: 'media' })
        const ok = f.nodo('accion.responder', 1040, -70, { texto: '{descarga.titulo}' })
        const err = f.nodo('accion.responder', 1040, 70, { texto: 'No pude bajarlo: {error}' })
        const no = f.nodo('accion.responder', 520, 210, { texto: 'Mandame /bajar y el enlace del video.' })
        f.conectar(t, 'siguiente', x)
        f.conectar(x, 'si', re)
        f.conectar(re, 'siguiente', d)
        f.conectar(d, 'ok', ok)
        f.conectar(d, 'error', err)
        f.conectar(x, 'no', no)
      },
    },
    {
      nombre: 'Música por #etiqueta',
      descripcion: 'Si un mensaje tiene una #etiqueta, busca el audio en YouTube y lo manda.',
      armar(f) {
        const t = f.nodo('disparador.mensaje', 0, 0)
        const x = f.nodo('logica.extraer', 260, 0, { texto: '{texto}', buscar: 'etiqueta' })
        const d = f.nodo('avanzado.descargar', 520, -70, { enlace: '{texto}', entregar: 'audio', buscar: true })
        const err = f.nodo('accion.responder', 780, -70, { texto: 'No encontré: {error}' })
        f.conectar(t, 'siguiente', x)
        f.conectar(x, 'si', d)
        f.conectar(d, 'error', err)
      },
    },
    {
      nombre: 'Cerrar el grupo de noche',
      descripcion: 'Poné el id del grupo (…@g.us) en el chat de los disparadores y en el campo Grupo.',
      armar(f) {
        const t1 = f.nodo('disparador.horario', 0, -70, { hora: '23:00', dias: 'todos', chat: '' })
        const cerrar = f.nodo('avanzado.grupo', 260, -70, { accion: 'cerrar', grupo: '' })
        const t2 = f.nodo('disparador.horario', 0, 140, { hora: '08:00', dias: 'todos', chat: '' })
        const abrir = f.nodo('avanzado.grupo', 260, 140, { accion: 'abrir', grupo: '' })
        f.conectar(t1, 'siguiente', cerrar)
        f.conectar(t2, 'siguiente', abrir)
      },
    },
    {
      nombre: 'Charla con Gemini',
      descripcion: 'Con /ia y una pregunta, se la hace a Gemini y responde con lo que contesta.',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'ia' })
        const ia = f.nodo('avanzado.ia', 260, 0, { proveedor: 'gemini', pregunta: '{args}', memoria: true })
        const ok = f.nodo('accion.responder', 520, -70, { texto: '{respuesta}' })
        const err = f.nodo('accion.responder', 520, 70, { texto: 'No pude preguntarle: {error}' })
        f.conectar(t, 'siguiente', ia)
        f.conectar(ia, 'ok', ok)
        f.conectar(ia, 'error', err)
      },
    },
    {
      nombre: 'Notas en una base',
      descripcion: 'Con /nota guarda el texto en una base del celu. Sin texto, muestra las últimas notas del chat.',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'nota' })
        const q = f.nodo('condicion.texto', 260, 0, { valor: '{args}', operador: 'vacio' })
        const crear = f.nodo('avanzado.sql', 520, -70, {
          base: 'notas',
          consulta: 'CREATE TABLE IF NOT EXISTS notas (id INTEGER PRIMARY KEY, chat TEXT, autor TEXT, texto TEXT, fecha TEXT DEFAULT CURRENT_TIMESTAMP)',
          parametros: '',
        })
        const guardar = f.nodo('avanzado.sql', 780, -70, {
          base: 'notas',
          consulta: 'INSERT INTO notas (chat, autor, texto) VALUES (?, ?, ?)',
          parametros: '{chat}\n{autor}\n{args}',
        })
        const anotado = f.nodo('accion.responder', 1040, -70, { texto: 'Anotado ✓' })
        const leer = f.nodo('avanzado.sql', 520, 140, {
          base: 'notas',
          consulta: 'SELECT texto, fecha FROM notas WHERE chat = ? ORDER BY id DESC LIMIT 5',
          parametros: '{chat}',
        })
        const armarLista = f.nodo('logica.codigo', 780, 140, {
          codigo: `const filas = Array.isArray(vars.filas) ? vars.filas : []
return { lista: filas.map((f) => '• ' + f.texto).join('\\n') || 'No hay notas todavía.' }`,
        })
        const mostrar = f.nodo('accion.responder', 1040, 140, { texto: '{lista}' })
        const falla = f.nodo('accion.responder', 780, 280, { texto: 'Falló la base: {error}' })
        f.conectar(t, 'siguiente', q)
        f.conectar(q, 'no', crear)
        f.conectar(crear, 'ok', guardar)
        f.conectar(guardar, 'ok', anotado)
        f.conectar(q, 'si', leer)
        f.conectar(leer, 'ok', armarLista)
        f.conectar(armarLista, 'ok', mostrar)
        f.conectar(crear, 'error', falla)
        f.conectar(guardar, 'error', falla)
        f.conectar(leer, 'error', falla)
      },
    },
    {
      nombre: 'Aviso en el celu',
      descripcion: 'Con /avisame, muestra una notificación en el celu (necesita termux-api).',
      armar(f) {
        const t = f.nodo('disparador.comando', 0, 0, { nombre: 'avisame' })
        const tx = f.nodo('avanzado.termux', 260, 0, { comando: 'termux-notification --title "La boticaria" --content "$1"', argumentos: '{autor}: {args}' })
        const ok = f.nodo('accion.responder', 520, -70, { texto: 'Listo, te avisé en el celu.' })
        const err = f.nodo('accion.responder', 520, 70, { texto: 'No pude: {error}. ¿Instalaste termux-api?' })
        f.conectar(t, 'siguiente', tx)
        f.conectar(tx, 'ok', ok)
        f.conectar(tx, 'error', err)
      },
    },
  ]

  // Arma los ejemplos como flujos listos (sin ids de flujo repetidos entre sí). Función pura.
  function construirEjemplos(tipos) {
    return EJEMPLOS.map((def) => {
      const f = fabricaEjemplo(tipos)
      def.armar(f)
      return { id: nuevoId('f', new Set()), nombre: def.nombre, descripcion: def.descripcion, activo: false, nodos: f.nodos, conexiones: f.conexiones }
    })
  }

  function abrirEjemplos() {
    const cuerpo = el('div', 'lista-dialogo')
    cuerpo.append(el('p', 'ayuda', 'Se agrega como flujo nuevo, apagado. Después lo podés cambiar y guardar.'))
    construirEjemplos(estado.tipos).forEach((ej, i) => {
      const b = el('button', 'item-ejemplo')
      b.type = 'button'
      b.append(el('strong', '', ej.nombre), el('span', 'ayuda', ej.descripcion))
      b.addEventListener('click', () => agregarEjemplo(i))
      cuerpo.append(b)
    })
    abrirDialogo('Ejemplos', cuerpo)
  }

  function agregarEjemplo(indice) {
    if (estado.flujos.length >= lim().flujos) return avisar(`Ya tenés ${lim().flujos} flujos (el máximo).`, 'error')
    const ids = new Set(estado.flujos.map((f) => f.id))
    const flujo = construirEjemplos(estado.tipos)[indice]
    flujo.id = nuevoId('f', ids)
    registrar()
    estado.flujos.push(flujo)
    estado.flujoId = flujo.id
    estado.seleccion = null
    cerrarDialogo()
    renderTodo()
    encajar()
  }

  // ================= borrador y guardado =================

  function programarBorrador() {
    clearTimeout(estado.timerBorrador)
    if (!estaSucio()) {
      if (estado.borradorActivo) {
        estado.borradorActivo = false
        try {
          localStorage.removeItem(CLAVE_BORRADOR)
        } catch (e) {
          // sin almacenamiento, no hay borrador que borrar
        }
      }
      return
    }
    estado.borradorActivo = true
    estado.timerBorrador = setTimeout(guardarBorrador, 1000)
  }

  function guardarBorrador() {
    try {
      localStorage.setItem(CLAVE_BORRADOR, JSON.stringify({ guardado: Date.now(), flujos: estado.flujos, flujoId: estado.flujoId }))
    } catch (e) {
      // si no entra en el almacenamiento, se sigue sin borrador
    }
  }

  function ofrecerBorrador() {
    let borrador = null
    try {
      borrador = JSON.parse(localStorage.getItem(CLAVE_BORRADOR) || 'null')
    } catch (e) {
      borrador = null
    }
    if (!borrador || !Array.isArray(borrador.flujos) || JSON.stringify(borrador.flujos) === estado.guardadoSnap) {
      try {
        localStorage.removeItem(CLAVE_BORRADOR)
      } catch (e) {
        // nada que hacer
      }
      return
    }
    D.bannerBorrador.hidden = false
    D.btnRecuperar.addEventListener('click', () => {
      registrar()
      estado.flujos = borrador.flujos
      estado.flujoId = flujoExiste(borrador.flujoId) ? borrador.flujoId : estado.flujos.length ? estado.flujos[0].id : null
      estado.seleccion = null
      D.bannerBorrador.hidden = true
      renderTodo()
      encajar()
    })
    D.btnDescartar.addEventListener('click', () => {
      D.bannerBorrador.hidden = true
      try {
        localStorage.removeItem(CLAVE_BORRADOR)
      } catch (e) {
        // nada que hacer
      }
    })
  }

  const flujoExiste = (id) => estado.flujos.some((f) => f.id === id)

  async function guardar() {
    if (!estaSucio()) return avisar('Ya está guardado.')
    if (estado.guardando) return
    estado.guardando = true
    actualizarBarra()
    const enviado = JSON.stringify(estado.flujos)
    try {
      const r = await api('PUT', '/flujos', { flujos: estado.flujos })
      const servidor = Array.isArray(r.flujos) ? r.flujos : []
      if (JSON.stringify(estado.flujos) === enviado) {
        estado.flujos = servidor
        estado.guardadoSnap = JSON.stringify(servidor)
        if (!flujoExiste(estado.flujoId)) estado.flujoId = servidor.length ? servidor[0].id : null
        const f = flujoActual()
        const s = estado.seleccion
        if (s && s.tipo === 'nodo' && !nodoDe(f, s.id)) estado.seleccion = null
        if (s && s.tipo === 'cnx' && !(f && f.conexiones.some((c) => esLaCnx(s, c)))) estado.seleccion = null
        try {
          localStorage.removeItem(CLAVE_BORRADOR)
        } catch (e) {
          // nada que hacer
        }
        estado.borradorActivo = false
        renderTodo()
        avisar('Guardado. El bot ya lo usa.')
      } else {
        // se cambió algo mientras se guardaba: se mantienen los cambios locales y queda marcado como sin guardar
        estado.guardadoSnap = JSON.stringify(servidor)
        actualizarSucio()
        avisar('Se guardó la versión anterior. Hay cambios nuevos: guardá otra vez.', 'error')
      }
    } catch (err) {
      gestionarError(err)
    } finally {
      estado.guardando = false
      actualizarBarra()
    }
  }

  // ================= diálogos =================

  function abrirDialogo(titulo, cuerpo) {
    cerrarDialogo()
    const velo = el('div', 'velo velo-dialogo')
    const caja = el('div', 'dialogo')
    caja.setAttribute('role', 'dialog')
    caja.setAttribute('aria-modal', 'true')
    caja.setAttribute('aria-label', titulo)
    const cab = el('div', 'dialogo-cab')
    const x = el('button', 'btn-icono', '✕')
    x.type = 'button'
    x.setAttribute('aria-label', 'Cerrar')
    x.title = 'Cerrar'
    x.addEventListener('click', cerrarDialogo)
    cab.append(el('h2', '', titulo), x)
    caja.append(cab, cuerpo)
    velo.append(caja)
    velo.addEventListener('pointerdown', (e) => {
      if (e.target === velo) cerrarDialogo()
    })
    D.capas.append(velo)
    estado.dialogo = velo
    const primero = caja.querySelector('input, select, textarea, button:not(.btn-icono)')
    if (primero) primero.focus()
    return caja
  }

  function cerrarDialogo() {
    if (!estado.dialogo) return
    estado.dialogo.remove()
    estado.dialogo = null
  }

  function abrirAyuda() {
    const cuerpo = el('div', 'ayuda-texto')
    const bloques = [
      ['Qué es un flujo', 'Un flujo es un dibujo de pasos que el bot sigue cuando pasa algo. Empieza en un disparador (un comando, una palabra, un horario) y sigue por las flechas.'],
      ['Tipos de nodo', 'Disparadores: cuándo arranca. Condiciones: eligen un camino (sí o no). Lógica: guardan variables, cuentan, esperan o ejecutan código. Acciones: lo que hace el bot (responder, reaccionar, preguntarle a Mica, pedir algo a internet).'],
      ['Cómo conectar', 'Arrastrá desde un círculo de la derecha de un nodo hasta otro nodo. Para borrar una conexión, tocala y apretá la ✕.'],
      ['Variables', 'Escribí {nombre} dentro de un texto para usar un valor: {autor}, {texto}, {args}... Los nodos que guardan valores agregan sus variables a la lista. Cuánto dura cada una: solo esta vez, en este chat, para una persona o para todos.'],
      ['Probar', 'Mirá qué pasos haría el flujo con un mensaje de prueba. Prueba lo que tenés en pantalla, aunque no lo hayas guardado.'],
      ['Guardar', 'Guardar aplica los cambios al bot en el momento.'],
      ['Exportar e importar', 'Exportar baja un archivo .json con tus flujos. Importar trae flujos de ese archivo: llegan apagados, para que los revises antes de guardar.'],
      ['Código JavaScript', 'Es para usuarios avanzados. Recibe vars y devuelve un objeto con las variables nuevas. Corre aislado y con 1 segundo como máximo.'],
      ['Atajos', 'Ctrl+S guarda · Ctrl+Z deshace · Ctrl+Y o Ctrl+Shift+Z rehacen · Supr borra el nodo o la conexión elegida · Esc cierra ventanas.'],
    ]
    for (const [titulo, texto] of bloques) {
      cuerpo.append(el('h3', 'subtitulo', titulo), el('p', '', texto))
    }
    abrirDialogo('Ayuda', cuerpo)
  }

  // ================= claves de IA =================

  // Las claves nunca se muestran, ni se guardan en estado ni en localStorage: el input las tiene
  // solo hasta que se envían, y se vacía apenas se leen.
  function abrirClaves() {
    const cuerpo = el('div', 'lista-dialogo')
    cuerpo.append(
      el(
        'p',
        'ayuda claves-intro',
        'Las claves quedan en el celu, aparte de los flujos: no se exportan ni van en las copias. También se cargan en Termux con: boticaria desarrollador claves',
      ),
    )
    const lista = el('div', 'lista-dialogo')
    cuerpo.append(lista)
    abrirDialogo('Claves de IA', cuerpo)
    cargarClaves(lista)
  }

  async function cargarClaves(lista) {
    lista.replaceChildren(el('p', 'ayuda', 'Cargando…'))
    let r
    try {
      r = await api('GET', '/flujos/claves')
    } catch (err) {
      if (err.apagado || err.estado === 401) return gestionarError(err)
      return lista.replaceChildren(el('p', 'error-prueba', err.message || MSG_RED))
    }
    const claves = r && r.claves && typeof r.claves === 'object' ? r.claves : {}
    const proveedores = estado.tipos.proveedores || {}
    const filas = Object.entries(proveedores).map(([id, p]) => filaClave(id, p, claves))
    lista.replaceChildren(...(filas.length ? filas : [el('p', 'ayuda', 'No hay proveedores de IA.')]))
  }

  // Una fila por proveedor: nombre, estado, dónde conseguir la clave, modelo recomendado y el campo para cargarla.
  function filaClave(id, p, claves) {
    const nombre = p.nombre || id
    const cargada = !!claves[id]
    const fila = el('div', 'clave-fila')
    const cab = el('div', 'clave-cab')
    let textoEstado = 'sin cargar'
    if (!p.clave) textoEstado = 'No necesita clave'
    else if (cargada) textoEstado = 'cargada ✓'
    cab.append(el('strong', '', nombre), el('span', 'clave-estado' + (cargada ? ' cargada' : ''), textoEstado))
    fila.append(cab)
    if (p.donde) {
      const sinEsquema = String(p.donde).replace(/^https?:\/\//, '')
      const enlace = el('a', '', sinEsquema)
      enlace.href = 'https://' + sinEsquema
      enlace.target = '_blank'
      enlace.rel = 'noopener noreferrer'
      const linea = el('p', 'ayuda', 'Conseguila en ')
      linea.append(enlace)
      fila.append(linea)
    }
    if (p.modelo) fila.append(el('p', 'ayuda', 'Modelo recomendado: ' + p.modelo))
    if (p.clave) fila.append(formularioClave(id, nombre, cargada, fila))
    return fila
  }

  function formularioClave(id, nombre, cargada, fila) {
    const form = el('div', 'clave-form')
    const input = el('input')
    input.type = 'password'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.setAttribute('autocapitalize', 'off')
    input.placeholder = cargada ? 'Nueva clave (reemplaza la actual)' : 'Pegá la clave'
    input.setAttribute('aria-label', 'Clave de ' + nombre)
    const guardar = el('button', 'btn btn-primario', 'Guardar')
    guardar.type = 'button'
    form.append(input, guardar)
    const botones = [guardar]
    let borrar = null
    if (cargada) {
      borrar = el('button', 'btn btn-peligro', 'Borrar')
      borrar.type = 'button'
      form.append(borrar)
      botones.push(borrar)
    }
    guardar.addEventListener('click', () => {
      const valor = input.value.trim()
      input.value = ''
      if (!valor) return avisar('Escribí la clave primero (o tocá Borrar).', 'error')
      enviarClave(id, valor, fila, botones)
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        guardar.click()
      }
    })
    if (borrar) {
      borrar.addEventListener('click', () => {
        input.value = ''
        if (!window.confirm(`¿Borrar la clave de ${nombre}?`)) return
        enviarClave(id, '', fila, botones)
      })
    }
    return form
  }

  // Guarda (clave con texto) o borra (clave '') y redibuja solo esa fila con la respuesta del guardián.
  async function enviarClave(id, clave, fila, botones) {
    botones.forEach((b) => (b.disabled = true))
    try {
      const r = await api('PUT', '/flujos/claves', { proveedor: id, clave })
      const claves = r && r.claves && typeof r.claves === 'object' ? r.claves : {}
      const p = (estado.tipos.proveedores || {})[id] || {}
      fila.replaceWith(filaClave(id, p, claves))
      avisar(clave ? 'Clave guardada.' : 'Clave borrada.')
    } catch (err) {
      botones.forEach((b) => (b.disabled = false))
      gestionarError(err)
    }
  }

  // ================= acciones de la barra y eventos =================

  const ACCIONES = {
    nuevo: () => nuevoFlujo(),
    duplicar: () => duplicarFlujo(),
    borrar: () => borrarFlujo(),
    deshacer: () => deshacer(),
    rehacer: () => rehacer(),
    guardar: () => guardar(),
    probar: () => abrirProbar(),
    exportar: () => abrirExportar(),
    importar: () => D.archivoImportar.click(),
    ejemplos: () => abrirEjemplos(),
    claves: () => abrirClaves(),
    ayuda: () => abrirAyuda(),
    ajustes: () => {
      seleccionar(null)
      estado.hojaForzada = true
      actualizarHoja()
    },
    agregar: () => abrirPaleta(),
    cerrarPaleta: () => cerrarPaleta(),
    cerrarInspector: () => {
      estado.hojaForzada = false
      seleccionar(null)
    },
    zoomMas: () => zoomCentro(1.2),
    zoomMenos: () => zoomCentro(1 / 1.2),
    encajar: () => encajar(),
  }

  function enlazarEventos() {
    D.selFlujo.addEventListener('change', () => cambiarFlujo(D.selFlujo.value))
    D.activoBarra.addEventListener('change', () => {
      const f = flujoActual()
      if (!f) return
      registrar()
      f.activo = D.activoBarra.checked
      renderSelector()
      if (!estado.seleccion) renderInspector()
      actualizarSucio()
    })

    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-accion]')
      if (b && ACCIONES[b.dataset.accion]) {
        ACCIONES[b.dataset.accion](b)
        if (b.classList.contains('menu-item')) D.menuMas.hidden = true
        return
      }
      if (!D.menuMas.hidden && !e.target.closest('.menu-mas')) D.menuMas.hidden = true
    })
    D.btnMas.addEventListener('click', (e) => {
      e.stopPropagation()
      D.menuMas.hidden = !D.menuMas.hidden
    })

    D.listaPaleta.addEventListener('click', (e) => {
      const item = e.target.closest('.item-paleta')
      if (!item) return
      const c = centroVisible()
      agregarNodo(item.dataset.tipo, c.x, c.y)
      if (esAngosto()) cerrarPaleta()
    })
    D.velo.addEventListener('click', () => cerrarPaleta())

    const lienzo = D.lienzo
    lienzo.addEventListener('pointerdown', onPointerDown)
    lienzo.addEventListener('pointermove', onPointerMove)
    lienzo.addEventListener('pointerup', onPointerUp)
    lienzo.addEventListener('pointercancel', onPointerUp)
    lienzo.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const p = coordLienzo(e)
        zoomEn(p.x, p.y, estado.escala * Math.exp(-e.deltaY * 0.0015))
      },
      { passive: false },
    )
    lienzo.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('text/plain')) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      }
    })
    lienzo.addEventListener('drop', (e) => {
      e.preventDefault()
      const tipo = e.dataTransfer.getData('text/plain')
      if (!tipoDe(tipo)) return
      const p = aMundo(coordLienzo(e))
      agregarNodo(tipo, p.x, p.y)
    })

    D.archivoImportar.addEventListener('change', () => {
      const archivo = D.archivoImportar.files && D.archivoImportar.files[0]
      D.archivoImportar.value = ''
      leerArchivoImportar(archivo)
    })

    document.addEventListener('keydown', onTecla)
    window.addEventListener('beforeunload', (e) => {
      if (!estaSucio()) return
      e.preventDefault()
      e.returnValue = ''
    })
    window.matchMedia('(max-width: 759px)').addEventListener('change', actualizarHoja)
  }

  function onTecla(e) {
    const tecla = e.key.toLowerCase()
    const ctrl = e.ctrlKey || e.metaKey
    if (e.key === 'Escape') {
      if (estado.dialogo) return cerrarDialogo()
      if (!D.menuMas.hidden) {
        D.menuMas.hidden = true
        return
      }
      if (D.paleta.classList.contains('abierta')) return cerrarPaleta()
      if (estado.seleccion) seleccionar(null)
      return
    }
    if (ctrl && tecla === 's') {
      e.preventDefault()
      return guardar()
    }
    if (estado.dialogo) return
    if (esCampo(e.target)) return
    if (ctrl && !e.shiftKey && tecla === 'z') {
      e.preventDefault()
      return deshacer()
    }
    if (ctrl && (tecla === 'y' || (e.shiftKey && tecla === 'z'))) {
      e.preventDefault()
      return rehacer()
    }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('nodo')) {
      seleccionar({ tipo: 'nodo', id: e.target.dataset.nodo })
      return revelarNodo(e.target.dataset.nodo)
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && estado.seleccion) {
      e.preventDefault()
      borrarSeleccion()
    }
  }

  // ================= arranque =================

  function cachear() {
    const id = (x) => document.getElementById(x)
    D.app = id('app')
    D.cargando = id('cargando')
    D.pantallaAviso = id('pantallaAviso')
    D.textoAviso = id('textoAviso')
    D.reintentarAviso = id('reintentarAviso')
    D.bloqueApagado = id('bloqueApagado')
    D.volverAviso = id('volverAviso')
    D.toasts = id('toasts')
    D.capas = id('capas')
    D.selFlujo = id('selFlujo')
    D.activoBarra = id('activoBarra')
    D.btnDeshacer = id('btnDeshacer')
    D.btnRehacer = id('btnRehacer')
    D.btnGuardar = id('btnGuardar')
    D.puntoSucio = id('puntoSucio')
    D.btnMas = id('btnMas')
    D.menuMas = id('menuMas')
    D.paleta = id('paleta')
    D.listaPaleta = id('listaPaleta')
    D.velo = id('velo')
    D.lienzo = id('lienzo')
    D.mundo = id('mundo')
    D.svg = id('conexiones')
    D.vacio = id('vacio')
    D.bannerDisparador = id('bannerDisparador')
    D.bannerBorrador = id('bannerBorrador')
    D.btnRecuperar = id('btnRecuperar')
    D.btnDescartar = id('btnDescartar')
    D.inspector = id('inspector')
    D.tituloInspector = id('tituloInspector')
    D.inspectorCuerpo = id('inspectorCuerpo')
    D.archivoImportar = id('archivoImportar')
    D.datalistGrupos = id('datalistGrupos')
  }

  function arrancar() {
    cachear()
    estado.token = leerToken()
    D.reintentarAviso.addEventListener('click', () => location.reload())
    enlazarEventos()
    actualizarBarra()
    cargarTodo()
  }

  // Probar y ejemplos sin navegador (la prueba de Node carga este archivo sin document).
  if (typeof window !== 'undefined') window.__flujosPrueba = { construirEjemplos }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar)
    else arrancar()
  }
})()
