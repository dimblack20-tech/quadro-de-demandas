'use strict';
/* Quadro de Demandas — versão pública compartilhada.
   Com Supabase configurado (config.js): login Google + allowlist + Realtime,
   todos veem os MESMOS dados. Sem configuração: modo demonstração local. */
(function () {
  const A = window.QDAlerts;
  const CFG = window.QD_CONFIG || {};
  const DEMO = !(CFG.supabaseUrl && CFG.supabaseAnonKey);
  const CATEGORIES = {
    ferias: 'Férias', manutencao: 'Manutenção de veículo', equipe: 'Equipe/frente',
    material: 'Material', administrativo: 'Administrativo', outro: 'Outro',
  };
  const ROLES = { admin: 'Admin', member: 'Membro', viewer: 'Visualizador' };
  const FILTERS = [
    ['abertas', 'Abertas'], ['urgentes', 'Urgentes'], ['atrasadas', 'Atrasadas'],
    ['hoje', 'Hoje'], ['proximos7', 'Próximos 7 dias'], ['concluidas', 'Concluídas'],
  ];

  const state = {
    mode: DEMO ? 'demo' : 'supabase',
    supabase: null, user: null, role: null, member: null,
    demands: [], members: [], filter: 'abertas', search: '',
    loading: true, error: '', blocked: false, realtimeOn: false,
    modal: null, // 'form' | 'members' | 'settings'
    editing: null, formPriority: 'normal', formDraft: null,
  };

  const $app = document.getElementById('app');
  const esc = (s) => String(s == null ? '' : s)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const canWrite = () => state.role === 'admin' || state.role === 'member';
  const isAdmin = () => state.role === 'admin';

  function todaySP() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
  }
  function fmtDate(iso) {
    if (!iso) return 'sem prazo';
    const [y, m, d] = String(iso).slice(0, 10).split('-');
    return d + '/' + m + '/' + y;
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  }
  function longDate() {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', weekday: 'long', day: 'numeric', month: 'long',
    }).format(new Date());
  }

  /* ---------------- Modo demonstração (local) ---------------- */
  const DEMO_KEY = 'qd-demo-v1';
  function demoSeed() {
    const mk = (id, title, assignee, category, due, priority, notes, status) => ({
      id, title, assignee, category, due_date: due, priority, notes: notes || null,
      status: status || 'open', created_by_name: 'Demonstração', created_by_email: null,
      created_at: new Date().toISOString(),
      completed_by_name: status === 'done' ? 'Demonstração' : null,
      completed_at: status === 'done' ? new Date().toISOString() : null,
    });
    const emDias = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    };
    return [
      mk('d1', 'Férias', 'Pessoa de exemplo', 'ferias', emDias(7), 'normal', 'Retorno em 20 dias'),
      mk('d2', 'Manutenção do caminhão', 'Equipe de exemplo', 'manutencao', emDias(1), 'urgent'),
      mk('d3', 'Equipe em outro local', 'Equipe de exemplo', 'equipe', emDias(3), 'normal'),
    ];
  }
  function demoLoad() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* segue para seed */ }
    return {
      role: 'admin',
      demands: demoSeed(),
      members: [
        { email: 'admin@exemplo.com', name: 'Admin (demo)', role: 'admin' },
        { email: 'membro@exemplo.com', name: 'Membro (demo)', role: 'member' },
        { email: 'leitura@exemplo.com', name: 'Visualizador (demo)', role: 'viewer' },
      ],
    };
  }
  function demoSave() {
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify({
        role: state.role, demands: state.demands, members: state.members,
      }));
    } catch (e) { /* armazenamento indisponível */ }
  }

  /* ---------------- Supabase ---------------- */
  async function initSupabase() {
    const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    state.supabase = mod.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    const { data } = await state.supabase.auth.getSession();
    state.user = data.session ? data.session.user : null;
    state.supabase.auth.onAuthStateChange(async (_event, session) => {
      state.user = session ? session.user : null;
      if (state.user) await loadRemote();
      else { state.role = null; state.demands = []; state.loading = false; render(); }
    });
    if (state.user) await loadRemote();
    else { state.loading = false; render(); }
  }

  async function loadRemote() {
    state.loading = true; state.error = ''; render();
    const email = (state.user.email || '').toLowerCase();
    const { data: member, error: mErr } = await state.supabase
      .from('members').select('*').eq('email', email).maybeSingle();
    if (mErr) { state.error = 'Erro ao conferir seu acesso: ' + mErr.message; state.loading = false; render(); return; }
    if (!member) { state.blocked = true; state.role = null; state.loading = false; render(); return; }
    state.blocked = false; state.member = member; state.role = member.role;
    const [dRes, memRes] = await Promise.all([
      state.supabase.from('demands').select('*').order('due_date', { ascending: true, nullsFirst: false }),
      state.supabase.from('members').select('*').order('email'),
    ]);
    if (dRes.error) state.error = 'Erro ao carregar demandas: ' + dRes.error.message;
    state.demands = dRes.data || [];
    state.members = memRes.data || [];
    state.loading = false;
    subscribeRealtime();
    render();
  }

  function subscribeRealtime() {
    if (state.realtimeOn || !state.supabase) return;
    state.realtimeOn = true;
    state.supabase.channel('quadro-demandas')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'demands' }, () => loadRemoteQuiet())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => loadRemoteQuiet())
      .subscribe();
  }
  let reloadTimer = null;
  function loadRemoteQuiet() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      const [dRes, memRes] = await Promise.all([
        state.supabase.from('demands').select('*').order('due_date', { ascending: true, nullsFirst: false }),
        state.supabase.from('members').select('*').order('email'),
      ]);
      if (!dRes.error) state.demands = dRes.data || [];
      if (!memRes.error) state.members = memRes.data || [];
      render();
    }, 250);
  }

  /* ---------------- Ações de demanda ---------------- */
  async function saveDemand(payload) {
    if (state.mode === 'demo') {
      if (state.editing) {
        const d = state.demands.find((x) => x.id === state.editing);
        Object.assign(d, payload);
      } else {
        state.demands.unshift(Object.assign({
          id: 'd' + Date.now(), status: 'open',
          created_by_name: 'Você (demo)', created_by_email: null,
          created_at: new Date().toISOString(), completed_by_name: null, completed_at: null,
        }, payload));
      }
      demoSave(); closeModal(); render(); return;
    }
    let res;
    if (state.editing) {
      res = await state.supabase.from('demands').update(payload).eq('id', state.editing);
    } else {
      res = await state.supabase.from('demands').insert(Object.assign({}, payload, {
        created_by_email: (state.user.email || '').toLowerCase(),
        created_by_name: state.member.name || state.user.email,
      }));
    }
    if (res.error) { alert('Não foi possível salvar: ' + res.error.message); return; }
    closeModal(); await loadRemoteQuiet();
  }

  async function toggleDone(d) {
    const done = d.status !== 'done';
    const patch = done
      ? { status: 'done', completed_at: new Date().toISOString(),
          completed_by_name: state.mode === 'demo' ? 'Você (demo)' : (state.member.name || state.user.email),
          completed_by_email: state.mode === 'demo' ? null : (state.user.email || '').toLowerCase() }
      : { status: 'open', completed_at: null, completed_by_name: null, completed_by_email: null };
    if (state.mode === 'demo') { Object.assign(d, patch); demoSave(); render(); return; }
    const { error } = await state.supabase.from('demands').update(patch).eq('id', d.id);
    if (error) alert('Não foi possível atualizar: ' + error.message);
    else loadRemoteQuiet();
  }

  async function deleteDemand(d) {
    if (!confirm('Apagar definitivamente a demanda "' + d.title + '"?')) return;
    if (state.mode === 'demo') {
      state.demands = state.demands.filter((x) => x.id !== d.id);
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('demands').delete().eq('id', d.id);
    if (error) alert('Não foi possível apagar: ' + error.message);
    else loadRemoteQuiet();
  }

  /* ---------------- Membros (admin) ---------------- */
  async function addMember(email, name, role) {
    email = email.trim().toLowerCase();
    if (!email) return;
    if (state.mode === 'demo') {
      if (state.members.some((m) => m.email === email)) { alert('Este e-mail já está na lista.'); return; }
      state.members.push({ email, name: name.trim() || null, role });
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('members')
      .insert({ email, name: name.trim() || null, role });
    if (error) alert('Não foi possível adicionar: ' + error.message);
    else loadRemoteQuiet();
  }
  async function setMemberRole(email, role) {
    if (state.mode === 'demo') {
      const m = state.members.find((x) => x.email === email);
      if (m) m.role = role;
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('members').update({ role }).eq('email', email);
    if (error) alert('Não foi possível alterar: ' + error.message);
    else loadRemoteQuiet();
  }
  async function removeMember(email) {
    if (!confirm('Remover ' + email + ' da lista de acesso?')) return;
    if (state.mode === 'demo') {
      state.members = state.members.filter((m) => m.email !== email);
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('members').delete().eq('email', email);
    if (error) alert('Não foi possível remover: ' + error.message);
    else loadRemoteQuiet();
  }

  /* ---------------- Push (estrutura pronta) ---------------- */
  function urlBase64ToUint8Array(base64) {
    const pad = '='.repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function enablePush() {
    if (state.mode === 'demo') {
      alert('Push só funciona na versão publicada com Supabase configurado. Ver README.');
      return;
    }
    if (!CFG.vapidPublicKey) {
      alert('Falta a chave pública VAPID no config.js (etapa do push no README).');
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      alert('Este navegador não suporta notificações push. No celular, instale o app na tela inicial primeiro.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { alert('Permissão de notificação negada.'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(CFG.vapidPublicKey),
    });
    const json = sub.toJSON();
    const { error } = await state.supabase.from('push_subscriptions').upsert({
      endpoint: json.endpoint,
      email: (state.user.email || '').toLowerCase(),
      p256dh: json.keys.p256dh, auth: json.keys.auth,
    }, { onConflict: 'endpoint' });
    if (error) alert('Não foi possível salvar a inscrição: ' + error.message);
    else alert('Notificações ativadas neste aparelho. O envio nos horários depende da função agendada (ver README).');
  }

  /* ---------------- Render ---------------- */
  function closeModal() { state.modal = null; state.editing = null; state.formDraft = null; render(); }

  function captureDemandForm() {
    const form = document.getElementById('demand-form');
    if (!form) return;
    state.formDraft = {
      title: document.getElementById('f-title').value,
      category: document.getElementById('f-category').value,
      assignee: document.getElementById('f-assignee').value,
      due_date: document.getElementById('f-due').value,
      notes: document.getElementById('f-notes').value,
    };
  }

  function cardHtml(d, today) {
    const level = A.alertLevel(d, today);
    const write = canWrite();
    const history = [];
    if (d.created_by_name) history.push('Criada por ' + esc(d.created_by_name) +
      (d.created_at ? ' em ' + fmtDateTime(d.created_at) : ''));
    if (d.status === 'done' && d.completed_by_name) {
      history.push('Concluída por ' + esc(d.completed_by_name) +
        (d.completed_at ? ' em ' + fmtDateTime(d.completed_at) : ''));
    }
    return '<article class="card ' + level + (d.status === 'done' ? ' done' : '') + '">' +
      '<div class="meta"><span class="chip">' + esc(CATEGORIES[d.category] || d.category) + '</span>' +
      '<span class="due ' + level + '">' + fmtDate(d.due_date) + ' · ' + esc(A.dueLabel(d, today)) + '</span>' +
      (d.priority === 'urgent' ? '<span class="urgent-tag">Urgente</span>' : '') + '</div>' +
      '<h3>' + esc(d.title) + '</h3>' +
      (d.assignee ? '<p class="assignee">👥 ' + esc(d.assignee) + '</p>' : '') +
      (d.notes ? '<p class="notes">' + esc(d.notes) + '</p>' : '') +
      (history.length ? '<p class="history">' + history.join(' · ') + '</p>' : '') +
      (write ? '<div class="row">' +
        (d.status === 'done'
          ? '<button class="btn" data-act="reopen" data-id="' + esc(d.id) + '">Reabrir</button>'
          : '<button class="btn green" data-act="done" data-id="' + esc(d.id) + '">✓ Concluir</button>') +
        '<button class="btn" data-act="edit" data-id="' + esc(d.id) + '">Editar</button>' +
        '<button class="btn danger-ghost" data-act="delete" data-id="' + esc(d.id) + '">Apagar</button>' +
      '</div>' : '') +
    '</article>';
  }

  function formModalHtml() {
    const d = state.editing ? state.demands.find((x) => x.id === state.editing) : null;
    const draft = state.formDraft || {};
    const v = (k) => esc(draft[k] !== undefined ? draft[k] : (d ? (d[k] || '') : ''));
    const selectedCategory = draft.category || (d && d.category);
    const catOptions = Object.keys(CATEGORIES).map((k) =>
      '<option value="' + k + '"' + (selectedCategory === k ? ' selected' : '') + '>' +
      CATEGORIES[k] + '</option>').join('');
    return '<div class="modal-back" data-act="backdrop"><div class="modal" role="dialog">' +
      '<h2>' + (d ? 'Editar demanda' : 'Nova demanda') + '</h2>' +
      '<form id="demand-form">' +
      '<div class="field"><label for="f-title">Demanda *</label>' +
      '<input id="f-title" required maxlength="160" value="' + v('title') + '" placeholder="Ex.: Levar material para a frente"></div>' +
      '<div class="field"><label>Prioridade</label><div class="seg">' +
      '<button type="button" data-priority="urgent" class="' +
        (state.formPriority === 'urgent' ? 'sel-urgent' : '') + '">🚨 Urgente</button>' +
      '<button type="button" data-priority="normal" class="' +
        (state.formPriority === 'normal' ? 'sel-normal' : '') + '">Normal</button></div></div>' +
      '<div class="field"><label for="f-category">Categoria</label>' +
      '<select id="f-category">' + catOptions + '</select></div>' +
      '<div class="field"><label for="f-assignee">Responsável / equipe</label>' +
      '<input id="f-assignee" maxlength="80" value="' + v('assignee') + '"></div>' +
      '<div class="field"><label for="f-due">Prazo</label>' +
      '<input id="f-due" type="date" value="' + v('due_date') + '"></div>' +
      '<div class="field"><label for="f-notes">Observação</label>' +
      '<textarea id="f-notes" rows="3" maxlength="600">' + v('notes') + '</textarea></div>' +
      '<div class="row"><button type="button" class="btn" data-act="close-modal">Cancelar</button>' +
      '<button type="submit" class="btn primary">Salvar</button></div>' +
      '</form></div></div>';
  }

  function membersModalHtml() {
    const rows = state.members.map((m) =>
      '<div class="member-row"><div><b>' + esc(m.name || m.email) + '</b>' +
      (m.name ? '<div class="small">' + esc(m.email) + '</div>' : '') + '</div>' +
      '<div><select data-member-role="' + esc(m.email) + '">' +
      Object.keys(ROLES).map((r) =>
        '<option value="' + r + '"' + (m.role === r ? ' selected' : '') + '>' + ROLES[r] + '</option>').join('') +
      '</select> <button class="btn danger-ghost" data-act="remove-member" data-id="' +
      esc(m.email) + '">Remover</button></div></div>').join('');
    return '<div class="modal-back" data-act="backdrop"><div class="modal" role="dialog">' +
      '<h2>Equipe com acesso</h2>' +
      '<p class="small">Só quem está nesta lista entra no quadro. <b>Admin</b> gerencia a lista; ' +
      '<b>Membro</b> adiciona, edita e conclui; <b>Visualizador</b> só lê.</p>' + rows +
      '<form id="member-form"><div class="field"><label for="m-email">E-mail Google da pessoa</label>' +
      '<input id="m-email" type="email" required placeholder="pessoa@gmail.com"></div>' +
      '<div class="field"><label for="m-name">Nome (opcional)</label><input id="m-name" maxlength="80"></div>' +
      '<div class="field"><label for="m-role">Papel</label><select id="m-role">' +
      '<option value="member">Membro</option><option value="viewer">Visualizador</option>' +
      '<option value="admin">Admin</option></select></div>' +
      '<div class="row"><button type="button" class="btn" data-act="close-modal">Fechar</button>' +
      '<button type="submit" class="btn primary">Adicionar</button></div></form></div></div>';
  }

  function settingsModalHtml() {
    const demo = state.mode === 'demo';
    return '<div class="modal-back" data-act="backdrop"><div class="modal" role="dialog">' +
      '<h2>Configurações</h2>' +
      (demo
        ? '<p><b>Modo demonstração:</b> os dados ficam só neste aparelho e <b>não sincronizam</b> ' +
          'com ninguém. Para a equipe usar os mesmos dados, publique com o Supabase (README do projeto).</p>' +
          '<div class="field"><label for="demo-role">Testar como</label><select id="demo-role">' +
          Object.keys(ROLES).map((r) =>
            '<option value="' + r + '"' + (state.role === r ? ' selected' : '') + '>' +
            ROLES[r] + '</option>').join('') + '</select></div>' +
          '<p class="small">Visualizador não vê botões de adicionar/editar/concluir. ' +
          'Só o Admin vê a tela de equipe.</p>'
        : '<p><b>Sincronizado:</b> você está no quadro compartilhado da equipe. ' +
          'Alterações de qualquer membro aparecem aqui sem recarregar.</p>' +
          '<p class="small">Conta: ' + esc(state.user.email) + ' · Papel: ' + esc(ROLES[state.role]) + '</p>') +
      '<h3>Notificações push</h3>' +
      '<p class="small">Estrutura pronta, mas o envio só liga depois de: gerar as chaves VAPID, ' +
      'preencher a chave pública no config.js, publicar a função push-alerts no Supabase e ' +
      'agendar 17h/7h. Passo a passo no README. Até lá, nenhum push é enviado.</p>' +
      '<div class="row"><button class="btn" data-act="enable-push">Ativar notificações neste aparelho</button>' +
      '<button class="btn primary" data-act="close-modal">Fechar</button></div>' +
      '</div></div>';
  }

  function render() {
    if (state.modal === 'form') captureDemandForm();
    const today = todaySP();
    if (state.loading) {
      $app.innerHTML = '<div class="center-screen"><p>Carregando o quadro…</p></div>';
      return;
    }
    if (state.mode === 'supabase' && !state.user) {
      $app.innerHTML = '<div class="center-screen"><div class="login-card">' +
        '<h1 class="title">Quadro de Demandas</h1>' +
        '<p>Entre com a conta Google cadastrada pelo administrador para ver o quadro da equipe.</p>' +
        (state.error ? '<div class="error">' + esc(state.error) + '</div>' : '') +
        '<button class="btn primary" data-act="login" style="width:100%;padding:13px">Entrar com Google</button>' +
        '</div></div>';
      return;
    }
    if (state.mode === 'supabase' && state.blocked) {
      $app.innerHTML = '<div class="center-screen"><div class="login-card">' +
        '<h1 class="title">Quadro de Demandas</h1>' +
        '<p>A conta <b>' + esc(state.user.email) + '</b> ainda não está na lista de acesso da equipe. ' +
        'Peça ao administrador para cadastrar este e-mail.</p>' +
        '<button class="btn" data-act="logout">Sair e trocar de conta</button></div></div>';
      return;
    }

    const sum = A.summarize(state.demands, today);
    const band = A.alertBand(state.demands, today);
    const next = A.nextDeadline(state.demands, today);
    const list = A.filterDemands(state.demands, state.filter, today, state.search);
    const counts = {};
    FILTERS.forEach(([key]) => {
      counts[key] = A.filterDemands(state.demands, key, today, '').length;
    });

    let html = '<main class="wrap">' +
      '<div class="topbar"><div><h1 class="title">Quadro de Demandas</h1>' +
      '<p class="date-line">' + esc(longDate()) + '</p></div>' +
      '<div class="actions">' +
      (isAdmin() ? '<button class="btn" data-act="open-members">👥 Equipe</button>' : '') +
      '<button class="btn" data-act="open-settings">⚙️ Configurações</button>' +
      (state.mode === 'supabase' ? '<button class="btn" data-act="logout">Sair</button>' : '') +
      '</div></div>';

    if (state.mode === 'demo') {
      html += '<div class="demo-banner">🧪 MODO DEMONSTRAÇÃO — dados só neste aparelho, ' +
        'sem sincronizar. Testando como: ' + esc(ROLES[state.role]) + '.</div>';
    } else {
      html += '<p class="sync-line">🟢 <b>Sincronizado</b> com a equipe · ' +
        esc(state.member && state.member.name ? state.member.name : state.user.email) +
        ' (' + esc(ROLES[state.role]) + ')</p>';
    }
    if (state.error) html += '<div class="error">' + esc(state.error) + '</div>';

    html += '<section class="counters">' +
      '<div class="counter"><div class="num">' + sum.overdue + '</div><div class="lbl">Atrasadas</div></div>' +
      '<div class="counter"><div class="num">' + sum.urgentOpen + '</div><div class="lbl">Urgentes abertas</div></div>' +
      '<div class="counter"><div class="num yellow">' + sum.dueToday + '</div><div class="lbl">Vencem hoje</div></div>' +
      '</section>';

    if (next) {
      html += '<p class="next-deadline">Próximo prazo: <b>' + esc(next.title) + '</b> — ' +
        fmtDate(next.due_date) + ' (' + esc(A.dueLabel(next, today)) + ')</p>';
    }

    if (band.length) {
      html += '<section class="alert-band"><h2>⚠️ Não esquecer</h2><ul>' +
        band.map((d) => '<li><b>' + esc(d.title) + '</b> ' + esc(A.dueLabel(d, today)) +
          (d.assignee ? ' · ' + esc(d.assignee) : '') +
          (d.priority === 'urgent' ? ' · <span class="urgent-tag">Urgente</span>' : '') +
          '</li>').join('') + '</ul></section>';
    }

    html += '<nav class="filters">' + FILTERS.map(([key, label]) =>
      '<button class="pill' + (state.filter === key ? ' active' : '') +
      '" data-filter="' + key + '">' + label + ' (' + counts[key] + ')</button>').join('') +
      '</nav>' +
      '<input class="search" id="search" type="search" placeholder="Buscar demanda, responsável…" value="' +
      esc(state.search) + '">';

    const sectionLabel = FILTERS.find(([k]) => k === state.filter)[1];
    html += '<h2 class="section-title">' + sectionLabel + ' <span>' + list.length + '</span></h2>';
    html += list.length
      ? '<section class="grid">' + list.map((d) => cardHtml(d, today)).join('') + '</section>'
      : '<div class="empty">Nenhuma demanda aqui.</div>';

    if (!canWrite()) {
      html += '<p class="small" style="margin-top:14px">Você está como visualizador: pode acompanhar o quadro, sem alterar nada.</p>';
    }
    html += '</main>';
    if (canWrite()) html += '<button class="fab" data-act="new">＋ Nova demanda</button>';
    if (state.modal === 'form') html += formModalHtml();
    if (state.modal === 'members') html += membersModalHtml();
    if (state.modal === 'settings') html += settingsModalHtml();
    $app.innerHTML = html;

    const search = document.getElementById('search');
    if (search) {
      search.addEventListener('input', () => {
        state.search = search.value;
        const pos = search.selectionStart;
        render();
        const again = document.getElementById('search');
        again.focus(); again.setSelectionRange(pos, pos);
      });
    }
    const form = document.getElementById('demand-form');
    if (form) form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveDemand({
        title: document.getElementById('f-title').value.trim(),
        category: document.getElementById('f-category').value,
        priority: state.formPriority,
        assignee: document.getElementById('f-assignee').value.trim() || null,
        due_date: document.getElementById('f-due').value || null,
        notes: document.getElementById('f-notes').value.trim() || null,
      });
    });
    const mForm = document.getElementById('member-form');
    if (mForm) mForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      addMember(document.getElementById('m-email').value,
        document.getElementById('m-name').value,
        document.getElementById('m-role').value);
    });
    document.querySelectorAll('[data-member-role]').forEach((sel) => {
      sel.addEventListener('change', () => setMemberRole(sel.dataset.memberRole, sel.value));
    });
    const demoRole = document.getElementById('demo-role');
    if (demoRole) demoRole.addEventListener('change', () => {
      state.role = demoRole.value; demoSave(); render();
    });
  }

  document.addEventListener('click', async (ev) => {
    const filterBtn = ev.target.closest('[data-filter]');
    if (filterBtn) { state.filter = filterBtn.dataset.filter; render(); return; }
    const prioBtn = ev.target.closest('[data-priority]');
    if (prioBtn) {
      state.formPriority = prioBtn.dataset.priority;
      document.querySelectorAll('[data-priority]').forEach((button) => {
        const selected = button.dataset.priority === state.formPriority;
        button.classList.toggle('sel-urgent', selected && state.formPriority === 'urgent');
        button.classList.toggle('sel-normal', selected && state.formPriority === 'normal');
      });
      return;
    }
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    const demand = state.demands.find((d) => String(d.id) === String(id));
    if (act === 'new') { state.editing = null; state.formPriority = 'normal'; state.formDraft = null; state.modal = 'form'; render(); }
    else if (act === 'edit' && demand) {
      state.editing = demand.id; state.formPriority = demand.priority; state.formDraft = null; state.modal = 'form'; render();
    }
    else if (act === 'done' || act === 'reopen') { if (demand) toggleDone(demand); }
    else if (act === 'delete') { if (demand) deleteDemand(demand); }
    else if (act === 'open-members') { state.modal = 'members'; render(); }
    else if (act === 'open-settings') { state.modal = 'settings'; render(); }
    else if (act === 'close-modal') closeModal();
    else if (act === 'backdrop' && ev.target === btn) closeModal();
    else if (act === 'remove-member') removeMember(id);
    else if (act === 'enable-push') enablePush();
    else if (act === 'login') {
      await state.supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.href.split('#')[0] },
      });
    } else if (act === 'logout') {
      await state.supabase.auth.signOut();
      state.user = null; state.role = null; state.blocked = false; render();
    }
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* PWA opcional */ });
  }

  if (state.mode === 'demo') {
    const saved = demoLoad();
    state.role = saved.role || 'admin';
    state.demands = saved.demands || [];
    state.members = saved.members || [];
    state.loading = false;
    render();
  } else {
    initSupabase().catch((e) => {
      state.loading = false;
      state.error = 'Não foi possível conectar ao Supabase: ' + e.message;
      render();
    });
  }
})();
