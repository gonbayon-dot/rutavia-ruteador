# Rutavia · Ruteador (prototipo)

Módulo ruteador de Rutavia para demos y validación con pymes de transporte. Un solo archivo (`index.html`), sin servidor.

- Mapa: OpenStreetMap (Leaflet). Distancias y tiempos por calle: servidor público de OSRM. Búsqueda de direcciones: Nominatim.
- Son servicios gratuitos de uso limitado, aptos para demo. Para clientes reales hace falta un proveedor con cuenta.
- Todos los datos son de ejemplo y se guardan solo en el navegador de quien lo usa.
- Librerías propias en `vendor/` (Leaflet 1.9.4, jsPDF 4.2.1, ExcelJS 4.4.0), sin CDN externo. La página tiene política de seguridad de contenido (CSP).
- Código propietario: ver `LICENSE`.

## Cuentas, nube y cobro (activar)
- `config.js`: claves públicas de Geoapify y Supabase, y links de los planes de Mercado Pago. Vacío = solo demo.
- `supabase/esquema.sql`: pegar en Supabase › SQL Editor. Empresas, usuarios, prueba de 30 días, límites por plan, invitaciones por código, historial de versiones y seguridad por empresa (RLS).
- Activar un pago: en el SQL Editor, `select activar_pago('Nombre de la empresa', 'flota', 1);`. Ver todas: `select * from panel_empresas;`.
- `cuenta.js`: ingreso, datos en la nube con aviso de conflictos, solo lectura si vence, planes y pagos.
- Mapas: la demo sin cuenta usa OSM/OSRM/Nominatim (permitido para demos gratis); las cuentas usan Geoapify, con caché local de distancias, recorridos y direcciones.

## Rutavia Chofer (app del chofer)
- `chofer/`: app web para el celular del chofer (sin cuenta). Se abre con el link que manda “Enviar al chofer” por WhatsApp.
- El chofer ve las paradas en orden y en el mapa, navega con Google Maps o Waze y confirma cada entrega: Entregado, No entregado (con motivo) o Reprogramado, con foto, firma, quién recibió, observaciones, hora y ubicación. Sin señal, guarda todo en el celular y lo envía cuando vuelve.
- Con cuenta: el viaje se publica en la nube con un código secreto (vence a los 7 días) y las confirmaciones aparecen solas en la pestaña Viajes, con foto y firma. En la demo, el viaje va dentro del link y las confirmaciones quedan en el celular.
- Activar: correr `supabase/chofer.sql` en Supabase › SQL Editor (después de `esquema.sql`).
