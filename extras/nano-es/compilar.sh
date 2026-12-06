#!/data/data/com.termux/files/usr/bin/bash
# Compila nano en español para Termux y deja un paquete listo para instalar.
#
# Termux compila todos sus paquetes sin traducciones (--disable-nls) y no trae libintl, así que su
# nano está solo en inglés. Acá se compila el nano original con -DENABLE_NLS y, en lugar de libintl,
# con traduccion.c: una tabla con la traducción oficial al español de nano (po/es.po).
#
# Uso: bash compilar.sh <archivo-de-salida.tar.xz>
#   El paquete tiene bin/, share/ y etc/ de nano, para descomprimir en $PREFIX.
# Necesita: clang make ncurses libandroid-support libmagic curl (el instalador los pone).
set -euo pipefail

VERSION_NANO=9.3
SHA256_NANO=a9affc52c9596ee0682bcdd4ceb3c0b235eb221d83d733dfd9b0dff45897cb0d
URL_NANO="https://www.nano-editor.org/dist/v9/nano-${VERSION_NANO}.tar.xz"

SALIDA="${1:?Uso: bash compilar.sh <archivo-de-salida.tar.xz>}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
PREFIJO="${PREFIX:-/data/data/com.termux/files/usr}"
TRABAJO="$(mktemp -d "${TMPDIR:-$PREFIJO/tmp}/nano-es.XXXXXX")"
trap 'rm -rf "$TRABAJO"' EXIT

cd "$TRABAJO"
echo "Bajando nano ${VERSION_NANO}..."
curl -fsSL --retry 2 -o nano.tar.xz "$URL_NANO"
echo "${SHA256_NANO}  nano.tar.xz" | sha256sum -c --quiet
tar xf nano.tar.xz
cd "nano-${VERSION_NANO}"

cp "$AQUI/libintl-es.h" "$AQUI/traduccion.c" "$AQUI/traduccion-tabla.h" .
clang -O2 -fPIC -c traduccion.c -o traduccion.o

echo "Preparando la compilación..."
# Las mismas opciones que usa Termux para su nano, más la traducción.
./configure --prefix="$PREFIJO" --disable-nls --enable-utf8 --with-wordbounds \
  ac_cv_header_glob_h=no ac_cv_header_pwd_h=no gl_cv_func_strcasecmp_works=yes \
  CC=clang CFLAGS="-O2" \
  CPPFLAGS="-DENABLE_NLS -include $PWD/libintl-es.h" \
  LIBS="$PWD/traduccion.o -landroid-support" >/dev/null

echo "Compilando (un par de minutos)..."
make -j"$(nproc 2>/dev/null || echo 2)" >/dev/null

DESTINO="$TRABAJO/destino"
make install DESTDIR="$DESTINO" >/dev/null
RAIZ_PAQUETE="$DESTINO$PREFIJO"
# Coloreado de sintaxis, igual que el nano de Termux
mkdir -p "$RAIZ_PAQUETE/etc"
echo "include \"$PREFIJO/share/nano/*nanorc\"" > "$RAIZ_PAQUETE/etc/nanorc"
mkdir -p "$RAIZ_PAQUETE/share/nano-es"
echo "$VERSION_NANO" > "$RAIZ_PAQUETE/share/nano-es/VERSION"
# No hace falta la documentación grande
rm -rf "$RAIZ_PAQUETE/share/doc" "$RAIZ_PAQUETE/share/info"

# Prueba: tiene que decir «Salir» en la ayuda de las teclas
if ! grep -aq "Guardar el b" "$RAIZ_PAQUETE/bin/nano"; then
  echo "ERROR: el nano compilado no quedó en español." >&2
  exit 1
fi

tar -C "$RAIZ_PAQUETE" -cJf "$SALIDA" .
echo "Listo: $SALIDA"
