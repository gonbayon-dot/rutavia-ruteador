# Rutavia · Ruteador (prototipo)

Módulo ruteador de Rutavia para demos y validación con pymes de transporte. Un solo archivo (`index.html`), sin servidor.

- Mapa: OpenStreetMap (Leaflet). Distancias y tiempos por calle: servidor público de OSRM. Búsqueda de direcciones: Nominatim.
- Son servicios gratuitos de uso limitado, aptos para demo. Para clientes reales hace falta un proveedor con cuenta.
- Todos los datos son de ejemplo y se guardan solo en el navegador de quien lo usa.
- Librerías propias en `vendor/` (Leaflet 1.9.4, jsPDF 4.2.1, ExcelJS 4.4.0), sin CDN externo. La página tiene política de seguridad de contenido (CSP).
- Código propietario: ver `LICENSE`.
