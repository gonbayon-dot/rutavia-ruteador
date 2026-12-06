/* Rutavia · cuentas, datos en la nube y suscripción (Supabase).
   Se carga antes que la app. Si no hay Supabase configurado, la app queda como demo. */
(function () {
  'use strict';
  const CFG = window.RUTAVIA_CONFIG || {};
  let listo; window.__nubeLista = new Promise(r => { listo = r; });
  window.__nube = null;
  if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || !window.supabase) { listo(); return; }

  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
  });
  window.__sb = sb;
  const SITIO = String(CFG.sitio || '').replace(/\/$/, '');
  const WA = String(CFG.whatsapp || '').replace(/\D/g, '');
  const VUELTA = location.origin + location.pathname;
  const N = { user: null, emp: null, rol: '', version: 0, miembros: [], invitaciones: [] };
  let A = null, sucio = false, guardando = false, otraVez = false, tSync = null, tRetry = null, avisoVencida = 0;

  const $ = s => document.querySelector(s);
  const h = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = d => d ? new Date(d).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const dias = d => { const x = (new Date(d) - Date.now()) / 864e5; return x <= 0 ? 0 : x < 1 ? 1 : Math.round(x); };
  const planNombre = id => ((CFG.planes || []).find(p => p.id === id) || {}).nombre || (id === 'prueba' ? 'Prueba' : id);
  const waLink = t => WA ? 'https://wa.me/' + WA + '?text=' + encodeURIComponent(t) : '';
  const pendKey = () => 'rutavia:emp:' + N.emp.id + ':pend';

  /* ---------- Diálogo ---------- */
  function dlg(html, opts) {
    const d = $('#dlg'); $('#dlgIn').innerHTML = (opts && opts.fijo ? '' : '<button class="x2" data-cerrar aria-label="Cerrar">×</button>') + html;
    d.dataset.fijo = opts && opts.fijo ? '1' : '';
    if (!d.open) d.showModal();
    const f = d.querySelector('input:not([type=checkbox])'); if (f) setTimeout(() => f.focus(), 30);
    return d;
  }
  function cerrar() { const d = $('#dlg'); if (d.open) d.close(); }
  function err(t) { const e = $('#dlgIn .err'); if (e) e.textContent = t || ''; }
  function ocupado(form, si, txt) { const b = form.querySelector('button[type=submit]'); if (b) { b.disabled = si; if (txt) b.textContent = txt; } }
  function traducir(e) {
    const m = String((e && (e.message || e.error_description)) || e || '');
    if (/Invalid login credentials/i.test(m)) return 'Email o contraseña incorrectos.';
    if (/Email not confirmed/i.test(m)) return 'Todavía no confirmaste tu email. Buscá el mensaje que te mandamos (revisá también spam).';
    if (/already registered|already been registered/i.test(m)) return 'Ya hay una cuenta con ese email. Ingresá o recuperá tu contraseña.';
    if (/Password should be|at least/i.test(m)) return 'La contraseña tiene que tener al menos 8 caracteres.';
    if (/rate limit|too many/i.test(m)) return 'Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'No hay conexión con el servidor. Revisá internet y probá de nuevo.';
    return m || 'Algo salió mal. Probá de nuevo.';
  }

  /* ---------- Ingreso ---------- */
  function dlgAuth(modo, aviso) {
    const alta = modo === 'alta';
    dlg(`<h2 id="dlgT">${alta ? 'Creá tu cuenta' : 'Ingresá a Rutavia'}</h2>
      <p class="muted">${alta ? '30 días de prueba gratis, sin tarjeta. Tus datos quedan guardados en la nube y los podés usar desde cualquier equipo.' : 'Usá el email y la contraseña de tu cuenta.'}</p>
      <div class="tabs2"><button class="btn ${alta ? '' : 'pri'}" data-modo="ingreso">Ingresar</button><button class="btn ${alta ? 'pri' : ''}" data-modo="alta">Crear cuenta</button></div>
      <form id="fAuth" novalidate>
        <label>Email<input type="email" name="email" autocomplete="email" required></label>
        <label>Contraseña<input type="password" name="clave" autocomplete="${alta ? 'new-password' : 'current-password'}" minlength="8" required></label>
        ${alta ? `<label class="chk"><input type="checkbox" name="acepto"> <span>Acepto los <a href="${h(SITIO)}/terminos.html" target="_blank" rel="noopener">Términos y condiciones</a> y la <a href="${h(SITIO)}/privacidad.html" target="_blank" rel="noopener">Política de privacidad</a>.</span></label>` : ''}
        <p class="err" role="alert">${h(aviso || '')}</p>
        <button class="btn pri" type="submit">${alta ? 'Crear cuenta' : 'Ingresar'}</button>
        ${alta ? '' : '<button class="btn sm" type="button" data-olvido>Olvidé mi contraseña</button>'}
      </form>`);
    $('#fAuth').onsubmit = async e => {
      e.preventDefault(); const f = e.target, email = f.email.value.trim().toLowerCase(), clave = f.clave.value; err('');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('Revisá el email.');
      if (clave.length < 8) return err('La contraseña tiene que tener al menos 8 caracteres.');
      if (alta && !f.acepto.checked) return err('Para crear la cuenta tenés que aceptar los términos.');
      ocupado(f, true);
      try {
        if (alta) {
          const { data, error } = await sb.auth.signUp({ email, password: clave, options: { emailRedirectTo: VUELTA, data: { acepto_terminos: new Date().toISOString() } } });
          if (error) throw error;
          if (!data.session) {
            dlg(`<h2 id="dlgT">Confirmá tu email</h2><p>Te mandamos un mensaje a <b>${h(email)}</b>. Abrí el enlace para activar la cuenta y volvé a ingresar.</p><p class="muted">Si no llega en unos minutos, revisá la carpeta de spam.</p><button class="btn pri" data-modo="ingreso">Ya lo confirmé, ingresar</button>`);
          }
        } else {
          const { error } = await sb.auth.signInWithPassword({ email, password: clave });
          if (error) throw error;
        }
      } catch (x) { err(traducir(x)); ocupado(f, false); }
    };
  }
  function dlgOlvido() {
    dlg(`<h2 id="dlgT">Recuperar contraseña</h2><p class="muted">Te mandamos un enlace para elegir una contraseña nueva.</p>
      <form id="fOlv"><label>Email<input type="email" name="email" autocomplete="email" required></label><p class="err" role="alert"></p><button class="btn pri" type="submit">Enviar enlace</button></form>`);
    $('#fOlv').onsubmit = async e => {
      e.preventDefault(); const f = e.target, email = f.email.value.trim(); ocupado(f, true);
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: VUELTA });
      if (error) { err(traducir(error)); ocupado(f, false); return; }
      dlg(`<h2 id="dlgT">Revisá tu email</h2><p>Si hay una cuenta con <b>${h(email)}</b>, te llega un enlace para elegir una contraseña nueva.</p>`);
    };
  }
  function dlgNuevaClave() {
    dlg(`<h2 id="dlgT">Elegí tu contraseña nueva</h2><form id="fNueva"><label>Contraseña nueva<input type="password" name="clave" autocomplete="new-password" minlength="8" required></label><p class="err" role="alert"></p><button class="btn pri" type="submit">Guardar contraseña</button></form>`, { fijo: true });
    $('#fNueva').onsubmit = async e => {
      e.preventDefault(); const f = e.target; if (f.clave.value.length < 8) return err('Al menos 8 caracteres.');
      ocupado(f, true); const { error } = await sb.auth.updateUser({ password: f.clave.value });
      if (error) { err(traducir(error)); ocupado(f, false); return; }
      cerrar(); A.toast('Contraseña actualizada.');
    };
  }

  /* ---------- Empresa ---------- */
  function inicial(ejemplo) {
    const d = A.demo(); if (ejemplo) return d;
    d.cli = []; d.ped = []; d.veh = []; d.viajes = []; d.inc = []; d.art = [];
    d.depos = [{ id: 'D1', nombre: 'Mi depósito', dir: '', lat: -34.6037, lng: -58.3816, abre: '07:00', cierra: '19:00', sinUbicar: true }];
    d.cfg.depoId = 'D1'; return d;
  }
  function dlgEmpresa() {
    dlg(`<h2 id="dlgT">Último paso: tu empresa</h2><p class="muted">Cuenta: ${h(N.user.email)}</p>
      <form id="fEmp"><label>Nombre de la empresa<input name="nombre" maxlength="120" required autocomplete="organization"></label>
        <label class="chk"><input type="checkbox" name="ej"> <span>Empezar con datos de ejemplo para practicar (después los podés borrar).</span></label>
        <p class="err" role="alert"></p><button class="btn pri" type="submit">Empezar la prueba gratis de 30 días</button></form>
      <hr style="border:0;border-top:1px solid var(--line);margin:18px 0 6px">
      <form id="fUnir"><label>¿Te invitaron a una empresa? Ingresá el código<input name="cod" maxlength="20" autocomplete="off" style="text-transform:uppercase"></label><button class="btn" type="submit">Unirme</button></form>
      <p style="margin:14px 0 0"><button class="btn sm" data-salir>Cerrar sesión</button></p>`, { fijo: true });
    $('#fEmp').onsubmit = async e => {
      e.preventDefault(); const f = e.target, nom = f.nombre.value.trim(); if (nom.length < 2) return err('Escribí el nombre de la empresa.');
      ocupado(f, true, 'Creando…');
      const { data, error } = await sb.rpc('crear_empresa', { p_nombre: nom, p_contenido: inicial(f.ej.checked) });
      if (error) { err(traducir(error)); ocupado(f, false, 'Empezar la prueba gratis de 30 días'); return; }
      cerrar(); await aplicar(data, true); A.toast('Listo: empezó tu prueba de 30 días.');
    };
    $('#fUnir').onsubmit = async e => {
      e.preventDefault(); const f = e.target; ocupado(f, true);
      const { data, error } = await sb.rpc('unirse', { p_codigo: f.cod.value.trim() });
      if (error) { err(traducir(error)); ocupado(f, false); return; }
      cerrar(); await aplicar(data, true); A.toast('Te sumaste a ' + data.empresa.nombre + '.');
    };
  }
  async function cargarEmpresa() {
    const { data, error } = await sb.rpc('mi_empresa');
    if (error) throw error;
    return data;
  }
  async function aplicar(r, nueva) {
    if (!r || !r.empresa) { modoDemo(false); dlgEmpresa(); return; }
    N.emp = r.empresa; N.rol = r.rol; N.version = +r.version || 0; N.miembros = r.miembros || []; N.invitaciones = r.invitaciones || [];
    A.setKey('rutavia:emp:' + N.emp.id);
    let datos = null, pend = null;
    try { pend = JSON.parse(localStorage.getItem(pendKey())); } catch (e) { pend = null; }
    if (pend && pend.base === N.version && pend.S) { try { datos = A.validar(pend.S); } catch (e) { datos = null; } if (datos) sucio = true; }
    if (!datos) { localStorage.removeItem(pendKey()); try { datos = A.validar(r.contenido); } catch (e) { datos = null; } }
    if (!datos) datos = inicial(false);
    A.S = datos; try { localStorage.setItem('rutavia:emp:' + N.emp.id, JSON.stringify(datos)); } catch (e) { }
    window.__nube = api;
    A.boot(); pintar();
    await A.setProv('geoapify');
    if (nueva) A.armar();
    if (sucio) programar(500);
    if (N.emp.estado === 'vencida') dlgPlanes(true);
  }
  function modoDemo(reboot) {
    window.__nube = null; N.emp = null; sucio = false;
    if (reboot) {
      A.setKey(A.keyDemo); let d = null;
      try { d = A.validar(JSON.parse(localStorage.getItem(A.keyDemo))); } catch (e) { d = null; }
      A.S = d || A.demo(); A.boot(); A.setProv('osm').then(() => A.armar());
    }
    pintar();
  }

  /* ---------- Sincronización ---------- */
  function setSync(t) { const e = $('#sync'); if (e) e.textContent = t; }
  function programar(ms) { clearTimeout(tSync); tSync = setTimeout(sync, ms == null ? 1500 : ms); }
  async function sync() {
    if (!N.emp || !sucio) return;
    if (guardando) { otraVez = true; return; }
    guardando = true; sucio = false; setSync('Guardando…');
    const enviado = A.S;
    const { data, error } = await sb.rpc('guardar_datos', { p_contenido: enviado, p_version: N.version });
    guardando = false;
    if (!error) {
      N.version = +data; if (!sucio) localStorage.removeItem(pendKey()); else guardarPend();
      setSync('Guardado en la nube ' + new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }));
      if (otraVez || sucio) { otraVez = false; programar(300); }
      return;
    }
    sucio = true; otraVez = false;
    const code = error.code || '';
    if (code === 'P0004') {
      setSync('');
      let r = null; try { r = await cargarEmpresa(); } catch (e) { r = null; }
      localStorage.removeItem(pendKey()); sucio = false;
      dlg(`<h2 id="dlgT">Hubo cambios de otra persona</h2><p>Alguien más de tu empresa guardó cambios al mismo tiempo. Cargamos la versión más reciente para no pisar su trabajo.</p><p class="muted">Los últimos cambios que hiciste en este equipo no se guardaron: revisalos y volvé a cargarlos si hace falta.</p><button class="btn pri" data-cerrar>Entendido</button>`);
      if (r) await aplicar(r);
      return;
    }
    if (code === 'P0003') { setSync('Sin guardar'); A.toast(error.message.replace(/^tu plan/, 'Tu plan') + '. Para ampliarlo mirá los planes.'); return; }
    if (code === 'P0002') { setSync('Sin guardar'); try { const r = await cargarEmpresa(); N.emp = r.empresa; } catch (e) { } pintar(); dlgPlanes(true); return; }
    if (code === '54000') { setSync('Sin guardar'); A.toast('Tus datos superan el tamaño máximo. Borrá viajes viejos y probá de nuevo.'); return; }
    setSync('Sin conexión: se guarda cuando vuelva');
    clearTimeout(tRetry); tRetry = setTimeout(() => programar(0), 15000);
  }
  function guardarPend() { try { localStorage.setItem(pendKey(), JSON.stringify({ base: N.version, S: A.S })); } catch (e) { } }

  const api = {
    cambio() {
      if (!N.emp) return;
      if (api.soloLectura()) { if (Date.now() - avisoVencida > 15000) { avisoVencida = Date.now(); setTimeout(() => A.toast('Tu suscripción no está activa: los cambios no se guardan.'), 0); } return; }
      sucio = true; guardarPend(); programar();
    },
    soloLectura() { return !!(N.emp && N.emp.estado === 'vencida'); },
    puedeVeh(n) {
      if (!N.emp) return true;
      if (n > N.emp.max_vehiculos) { A.toast('Tu plan incluye hasta ' + N.emp.max_vehiculos + ' vehículos.'); dlgPlanes(false); return false; }
      return true;
    },
    vista() { }
  };
  window.addEventListener('online', () => programar(0));
  window.addEventListener('beforeunload', e => { if (N.emp && (sucio || guardando)) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- Cuenta, plan y pagos ---------- */
  function estadoTxt() {
    const e = N.emp; if (!e) return '';
    if (e.estado === 'activa') return 'Plan ' + planNombre(e.plan) + ' activo hasta el ' + fecha(e.pago_hasta);
    if (e.estado === 'prueba') return 'Prueba gratis: quedan ' + dias(e.prueba_hasta) + ' días (hasta el ' + fecha(e.prueba_hasta) + ')';
    return 'Suscripción vencida' + (e.pago_hasta ? ' el ' + fecha(e.pago_hasta) : ' (la prueba terminó el ' + fecha(e.prueba_hasta) + ')');
  }
  function pintar() {
    const box = $('#acct'); if (!box) return; box.hidden = false;
    const btn = $('#acctBtn'), pill = $('#planPill');
    if (!N.user) { btn.textContent = 'Ingresar o crear cuenta'; pill.hidden = true; setSync('Demo: los datos quedan en este navegador'); return; }
    btn.textContent = 'Mi cuenta';
    if (!N.emp) { pill.hidden = true; setSync(''); return; }
    const e = N.emp; pill.hidden = false; pill.className = 'pill';
    if (e.estado === 'activa') { pill.textContent = 'Plan ' + planNombre(e.plan); pill.classList.add(dias(e.pago_hasta) <= 5 ? 'warn' : 'ok'); }
    else if (e.estado === 'prueba') { const d = dias(e.prueba_hasta); pill.textContent = 'Prueba: ' + d + (d === 1 ? ' día' : ' días'); pill.classList.add(d <= 7 ? 'warn' : 'ok'); }
    else { pill.textContent = 'Suscripción vencida'; pill.classList.add('bad'); }
    if (!sucio && !guardando) setSync('Guardado en la nube');
  }
  function dlgPlanes(forzado) {
    const e = N.emp, email = N.user ? N.user.email : '';
    const planes = (CFG.planes || []).map(p => {
      const ya = e && e.estado === 'activa' && e.plan === p.id;
      const link = String(p.link || '').startsWith('https://') ? p.link : '';
      const wa = waLink('Hola, quiero contratar el plan ' + p.nombre + ' de Rutavia. Empresa: ' + (e ? e.nombre : '') + '. Email de la cuenta: ' + email);
      return `<div class="box"><b>${h(p.nombre)}</b><b class="pr">${h(p.precio)}</b><span class="muted">por mes · ${h(p.detalle)}</span>
        ${ya ? '<span class="tag ok" style="margin:0">Tu plan actual</span>' : link ? `<a class="btn pri sm" href="${h(link)}" target="_blank" rel="noopener">Suscribirme con Mercado Pago</a>` : wa ? `<a class="btn pri sm" href="${h(wa)}" target="_blank" rel="noopener">Quiero este plan</a>` : ''}</div>`;
    }).join('');
    const aviso = waLink('Hola, ya pagué la suscripción de Rutavia. Empresa: ' + (e ? e.nombre : '') + '. Email de la cuenta: ' + email);
    dlg(`<h2 id="dlgT">${forzado ? 'Tu suscripción no está activa' : 'Planes de Rutavia'}</h2>
      ${forzado ? '<p>Podés ver tus datos y exportarlos, pero los cambios no se guardan hasta activar un plan.</p>' : e ? `<p class="muted">${h(estadoTxt())}</p>` : ''}
      <div class="planes">${planes}</div>
      <p class="muted">Precio final de lanzamiento, por mes, con Mercado Pago. Se renueva solo y lo cancelás cuando quieras. Pagá con el mismo email de tu cuenta${email ? ' (' + h(email) + ')' : ''}: activamos el plan dentro de las 24 horas hábiles.</p>
      ${aviso ? `<p><a class="btn sm" href="${h(aviso)}" target="_blank" rel="noopener">Ya pagué: avisar por WhatsApp</a></p>` : ''}`);
  }
  function dlgCuenta() {
    if (!N.emp) { dlgEmpresa(); return; }
    const e = N.emp, admin = N.rol === 'admin';
    const miembros = N.miembros.map(m => `<li>${h(m.email || '')} · ${m.rol === 'admin' ? 'administrador' : 'usuario'}${admin && m.rol !== 'admin' ? ` <button class="btn sm" data-quitar="${h(m.email)}">Quitar</button>` : ''}</li>`).join('');
    const invs = N.invitaciones.map(i => `<li><b style="font-family:ui-monospace,monospace;letter-spacing:.05em">${h(i.codigo)}</b> · vence el ${h(fecha(i.expira))} <button class="btn sm" data-copiar="${h(i.codigo)}">Copiar</button> <button class="btn sm" data-quitar="${h(i.codigo)}">Anular</button></li>`).join('');
    dlg(`<h2 id="dlgT">${h(e.nombre)}</h2><p class="muted">${h(N.user.email)} · ${admin ? 'administrador' : 'usuario'}</p>
      <div class="box"><b>${h(estadoTxt())}</b><br><span class="muted">Hasta ${e.max_vehiculos} vehículos y ${e.max_usuarios} usuarios.</span><div class="row" style="margin-top:8px"><button class="btn pri sm" data-planes>Ver planes y pagar</button></div></div>
      <div class="box"><h3>Usuarios</h3><ul style="margin:6px 0;padding-left:18px">${miembros}</ul>
        ${admin ? `${invs ? '<p class="muted" style="margin:6px 0 2px">Códigos de invitación (un uso, 7 días):</p><ul style="margin:0;padding-left:18px">' + invs + '</ul>' : ''}
        <div class="row" style="margin-top:8px"><button class="btn sm" data-invitar>Invitar a alguien</button></div><p class="err" role="alert"></p>
        <p class="muted" style="margin:4px 0 0">Generá un código y pasáselo. La otra persona crea su cuenta y lo ingresa.</p>` : ''}</div>
      <div class="row"><button class="btn sm" data-salir>Cerrar sesión</button></div>`);
  }
  async function rpcCuenta(fn, args) {
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) { err(traducir(error)); return; }
    N.miembros = data.miembros || []; N.invitaciones = data.invitaciones || []; N.emp = data.empresa; pintar(); dlgCuenta();
  }

  document.addEventListener('click', async ev => {
    const t = ev.target.closest('[data-cerrar],[data-modo],[data-olvido],[data-salir],[data-planes],[data-invitar],[data-quitar],[data-copiar],#acctBtn,#planPill');
    if (!t) return;
    if (t.matches('[data-cerrar]')) { cerrar(); return; }
    if (t.matches('[data-modo]')) { ev.preventDefault(); dlgAuth(t.dataset.modo); return; }
    if (t.matches('[data-olvido]')) { dlgOlvido(); return; }
    if (t.matches('[data-planes]') || t.id === 'planPill') { dlgPlanes(false); return; }
    if (t.matches('[data-invitar]')) { await rpcCuenta('invitar'); return; }
    if (t.matches('[data-quitar]')) { await rpcCuenta('quitar_acceso', { p_email: t.dataset.quitar }); return; }
    if (t.matches('[data-copiar]')) { try { await navigator.clipboard.writeText(t.dataset.copiar); A.toast('Código copiado'); } catch (e) { } return; }
    if (t.matches('[data-salir]')) {
      if (sucio) { await sync(); if (sucio && !confirm('Hay cambios que todavía no se guardaron en la nube. ¿Cerrar sesión igual?')) return; }
      cerrar(); await sb.auth.signOut(); return;
    }
    if (t.id === 'acctBtn') { N.user ? dlgCuenta() : dlgAuth('alta'); }
  });
  $('#dlg') && document.addEventListener('cancel', ev => { if (ev.target.id === 'dlg' && ev.target.dataset.fijo) ev.preventDefault(); }, true);

  async function entrar(user) {
    N.user = user; pintar();
    if (!$('#dlg').open) dlg('<h2 id="dlgT">Cargando tu empresa…</h2><p class="muted">Un momento.</p>', { fijo: true });
    try { const r = await cargarEmpresa(); if ($('#dlgT') && /Cargando/.test($('#dlgT').textContent)) cerrar(); await aplicar(r); }
    catch (e) { dlg(`<h2 id="dlgT">No pudimos cargar tu empresa</h2><p>${h(traducir(e))}</p><button class="btn pri" data-reintentar onclick="location.reload()">Reintentar</button> <button class="btn" data-salir>Cerrar sesión</button>`, { fijo: true }); }
  }

  document.addEventListener('rutavia:lista', async () => {
    A = window.__app; pintar();
    sb.auth.onAuthStateChange((ev, ses) => {
      setTimeout(async () => {
        if (ev === 'PASSWORD_RECOVERY') { N.user = ses && ses.user; pintar(); dlgNuevaClave(); return; }
        if (ev === 'SIGNED_OUT') { N.user = null; modoDemo(true); return; }
        if (ev === 'SIGNED_IN' && ses && ses.user && (!N.user || N.user.id !== ses.user.id)) { const d = $('#dlg'); if (d.open && !d.dataset.fijo) cerrar(); await entrar(ses.user); }
      }, 0);
    });
    try {
      const { data } = await sb.auth.getSession();
      if (data && data.session && (!N.user || N.user.id !== data.session.user.id)) await entrar(data.session.user);
    } catch (e) { }
    listo();
  });
})();
