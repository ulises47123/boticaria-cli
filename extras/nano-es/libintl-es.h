/* Lo que usa nano (y su gnulib) de <libintl.h>. compilar.sh lo copia también como libintl.h. Termux compila sin traducciones (--disable-nls) y no trae
 * libintl, así que estas funciones las da traduccion.c con la tabla en español adentro. */
#ifndef LIBINTL_ES_H
#define LIBINTL_ES_H

char *gettext(const char *msgid);
char *ngettext(const char *singular, const char *plural, unsigned long int n);
char *bindtextdomain(const char *domainname, const char *dirname);
char *textdomain(const char *domainname);
/* Las variantes con dominio y categoría las usa gnulib (lib/gettext.h); el dominio no importa acá. */
char *dgettext(const char *domainname, const char *msgid);
char *dcgettext(const char *domainname, const char *msgid, int category);
char *dngettext(const char *domainname, const char *singular, const char *plural, unsigned long int n);
char *dcngettext(const char *domainname, const char *singular, const char *plural, unsigned long int n,
                 int category);

#endif
