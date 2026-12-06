/* Configuración pública de Rutavia.
   Todo lo que va acá es público (se ve en el navegador), así que nunca pongas contraseñas ni claves secretas.
   - geoapifyKey: API key de Geoapify (myprojects.geoapify.com). Restringila a tu dominio en "Allowed origins".
   - supabaseUrl y supabaseAnonKey: Project URL y clave "anon public" de Supabase (Project Settings › API).
   - planes[].link: link del plan de suscripción de Mercado Pago. Si queda vacío, el botón abre WhatsApp.
   Mientras supabaseUrl esté vacío, la app funciona solo como demo (sin cuentas). */
window.RUTAVIA_CONFIG = {
  geoapifyKey: '525a2436ffa647e19fc9231d16a55004',
  supabaseUrl: 'https://kihqyefxpqlryzxsxdwp.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtpaHF5ZWZ4cHFscnl6eHN4ZHdwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY1OTUwODQsImV4cCI6MjExMjE3MTA4NH0.7YI_WPPknLAzmrjZYGVw_ZvEa_wa82rFLjFKhfQyBGk',
  sitio: 'https://gonbayon-dot.github.io',
  whatsapp: '5491131763801',
  planes: [
    { id: 'arranque', nombre: 'Arranque', precio: '$ 69.900', detalle: 'Hasta 3 vehículos y 2 usuarios', link: 'https://mpago.la/1MsNEZM' },
    { id: 'flota',    nombre: 'Flota',    precio: '$ 189.900', detalle: 'Hasta 10 vehículos y 5 usuarios', link: 'https://mpago.la/1dr69UE' },
    { id: 'empresa',  nombre: 'Empresa',  precio: '$ 499.900', detalle: 'Hasta 25 vehículos y 15 usuarios', link: 'https://mpago.la/33HvGq8' }
  ]
};
