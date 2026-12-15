# Netrunner v2 — primera versión para Hugo 0.139.x

Instalación: colocar esta carpeta dentro de themes/ del proyecto. No sobrescribe hugo.toml, contenido ni el tema Terminal.

Vista local con Terminal como fallback para shortcodes heredados:
```bash
hugo server --theme netrunner-v2,hugo-theme-terminal --disableFastRender
```

Los 8 posts existentes se clasifican inicialmente por su directorio original. Para nuevos artículos se recomienda declarar `area` con IT, OT/ICS, DFIR, Automatización, o General; `content_type` debe ser proyecto, laboratorio o artículo. `featured: true` fija un destacado; si no hay ninguno se usan los 3 más recientes. `cover` puede apuntar a una imagen del bundle local. La sección OT/ICS muestra solo publicaciones con área OT/ICS, status: completado y content_type: laboratorio o proyecto; no muestra borradores. La portada usa la ilustración conceptual Industrial Netrunner B.

El tema utiliza su propio baseof.html, sin invocar los partials head/header/footer/logo del proyecto original, de modo que no es necesario borrarlos. No borres los shortcodes originales. El tema Terminal permanece como soporte temporal de shortcodes.

No se altera ninguna URL de artículo ni archivo .md y no se publica nada. La validación final se realiza en la instalación local de Hugo con el contenido real. Si el build arroja un error, conservar su salida para ajustar compatibilidad.
