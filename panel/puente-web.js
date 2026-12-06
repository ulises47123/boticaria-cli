// Puente del panel para la web: hace de window.Botica con fetch, en lugar de la app de Android.
// Plain script (sin módulos). index.html lo carga antes que el resto del panel.
;(function () {
  'use strict'

  var CLAVE_TOKEN = 'boticaToken'
  var ERROR_RED = { error: 'red', mensaje: 'No se pudo hablar con el bot. Revisá que el panel siga encendido en Termux.' }

  // El token viene en el link (#t=...). Se guarda en la pestaña y se borra del link.
  var token = ''
  var coincidencia = /[#&]t=([^&]*)/.exec(location.hash)
  try {
    if (coincidencia && /^[0-9a-f]{32}$/.test(coincidencia[1])) sessionStorage.setItem(CLAVE_TOKEN, coincidencia[1])
    token = coincidencia && /^[0-9a-f]{32}$/.test(coincidencia[1]) ? coincidencia[1] : sessionStorage.getItem(CLAVE_TOKEN) || ''
  } catch (e) {
    token = coincidencia ? coincidencia[1] : ''
  }
  if (coincidencia) {
    try {
      history.replaceState(history.state, '', location.pathname + location.search)
    } catch (e) {
      // si no se puede cambiar el link, queda como está
    }
  }

  // Pide algo al guardián a través del panel. Nunca rechaza: si falla la red responde estado 0.
  function llamar(metodo, ruta, cuerpo) {
    var camino = ruta.charAt(0) === '/' ? ruta : '/' + ruta
    var opciones = { method: metodo || 'GET', headers: { 'x-token': token }, cache: 'no-store' }
    if (cuerpo) {
      opciones.headers['Content-Type'] = 'application/json'
      opciones.body = cuerpo
    }
    return fetch('/api' + camino, opciones)
      .then(function (r) {
        return r.text().then(function (texto) { return { estado: r.status, texto: texto } })
      })
      .catch(function () {
        return { estado: 0, texto: JSON.stringify(ERROR_RED) }
      })
  }

  function responder(id, estado, texto) {
    window.boticaRespuesta(id, estado, texto)
  }

  function pedir(id, metodo, ruta, cuerpo) {
    llamar(metodo, ruta, cuerpo).then(function (r) { responder(id, r.estado, r.texto) })
  }

  function descargar(blob, nombre) {
    var url = URL.createObjectURL(blob)
    var a = document.createElement('a')
    a.href = url
    a.download = nombre
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(function () { URL.revokeObjectURL(url) }, 4000)
  }

  // Exportar: el guardián arma el archivo (JSON) y el navegador lo baja.
  function guardarArchivo(id, nombre, ruta, cuerpo) {
    llamar('POST', ruta, cuerpo).then(function (r) {
      if (r.estado !== 200) return responder(id, r.estado, r.texto)
      descargar(new Blob([r.texto], { type: 'application/json' }), nombre)
      responder(id, 200, JSON.stringify({ ok: true, nombre: nombre }))
    })
  }

  // Importar: un <input type=file> oculto; el contenido va al guardián, que lo revisa.
  function elegirArchivo(id, ruta) {
    var entrada = document.createElement('input')
    var elegido = false
    entrada.type = 'file'
    entrada.accept = '.boticaria,application/json'
    entrada.hidden = true
    entrada.addEventListener('change', function () {
      elegido = true
      var archivo = entrada.files && entrada.files[0]
      entrada.remove()
      if (!archivo) return responder(id, 200, JSON.stringify({ cancelado: true }))
      var lector = new FileReader()
      lector.onload = function () {
        llamar('POST', ruta, String(lector.result || '')).then(function (r) { responder(id, r.estado, r.texto) })
      }
      lector.onerror = function () {
        responder(id, 400, JSON.stringify({ error: 'archivo', mensaje: 'No se pudo leer el archivo.' }))
      }
      lector.readAsText(archivo)
    })
    entrada.addEventListener('cancel', function () {
      if (elegido) return
      entrada.remove()
      responder(id, 200, JSON.stringify({ cancelado: true }))
    })
    document.body.appendChild(entrada)
    entrada.click()
  }

  // Idioma: el de la página, si es uno de los del panel (es, en_US, en_GB, de). Por defecto, español.
  function idioma() {
    var lista = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || '']
    for (var i = 0; i < lista.length; i++) {
      var p = String(lista[i] || '').toLowerCase()
      if (p === 'en-gb') return 'en_GB'
      if (p.indexOf('en') === 0) return 'en_US'
      if (p.indexOf('de') === 0) return 'de'
      if (p.indexOf('es') === 0) return 'es'
    }
    return 'es'
  }

  window.Botica = {
    pedir: pedir,
    idioma: idioma,
    // el panel usa su aspecto neón por defecto
    tema: function () { return '' },
    fondoImagen: function () { return '' },
    // no hay app a la que volver: solo retrocede en el historial si se puede
    cerrar: function () {
      try {
        history.back()
      } catch (e) {
        // nada que hacer
      }
    },
    guardarArchivo: guardarArchivo,
    elegirArchivo: elegirArchivo,
    temaParaExportar: function () { return '' },
    importarTema: function () { return false },
    // abrirTerminal no se define: consola.js oculta el botón si falta
  }
})()
