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
  const NEW_CATEGORY_VALUE = '__qd_new_category__';
  const ROLES = { admin: 'Admin', member: 'Membro', viewer: 'Visualizador' };
  const STATUSES = {
    open: 'Aberta', in_progress: 'Em andamento', waiting: 'Aguardando', done: 'Concluída',
  };
  const FILTERS = [
    ['abertas', 'Abertas'], ['minhas', 'Minhas'], ['urgentes', 'Urgentes'],
    ['atrasadas', 'Atrasadas'], ['hoje', 'Hoje'],
    ['proximos7', 'Próximos 7 dias'], ['concluidas', 'Concluídas'],
  ];
  // Categorias fixas (valores internos) + personalizadas criadas pelo
  // admin (o próprio nome é o valor gravado na demanda). A segunda
  // fileira é TODOS (tudo junto, padrão) + cada categoria disponível.
  function normalizeCategoryName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function cleanCategoryName(name) {
    return String(name || '').trim().replace(/\s+/g, ' ');
  }
  function allCategories() {
    const seen = new Set(Object.entries(CATEGORIES).flatMap(([key, label]) =>
      [normalizeCategoryName(key), normalizeCategoryName(label)]));
    seen.add('todos');
    const custom = (state.customCategories || [])
      .map(cleanCategoryName)
      .filter((name) => {
        const key = normalizeCategoryName(name);
        if (!name || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return Object.entries(CATEGORIES).concat(custom.map((name) => [name, name]));
  }
  function categoryFilters() {
    return [['todos', 'TODOS']].concat(allCategories());
  }
  function categoryLabel(value) {
    return CATEGORIES[value] || value || 'Outro';
  }
  function validateCategoryName(rawName) {
    const name = cleanCategoryName(rawName);
    if (!name) return { error: 'Digite o nome da nova categoria.' };
    if (name.length > 40) {
      return { error: 'O nome da categoria pode ter no máximo 40 caracteres.' };
    }
    const normalized = normalizeCategoryName(name);
    const duplicate = normalized === 'todos' || allCategories().some(([key, label]) =>
      normalizeCategoryName(key) === normalized ||
      normalizeCategoryName(label) === normalized);
    if (duplicate) return { error: 'Essa categoria já existe.' };
    return { name };
  }

  const state = {
    mode: DEMO ? 'demo' : 'supabase',
    supabase: null, user: null, role: null, member: null,
    demands: [], members: [], customCategories: [], categoriesAvailable: true,
    categoryDraft: '', formCategoryCreating: false,
    formCategoryDraft: '', formCategoryPrevious: '', formCategoryError: '',
    filter: 'abertas', category: 'todos', search: '',
    loading: true, error: '', blocked: false, realtimeOn: false,
    modal: null, // 'form' | 'members' | 'settings'
    editing: null, formPriority: 'normal', formDraft: null, duplicating: false,
    hiddenDemandIds: new Set(), pendingDeletes: new Map(), toasts: [],
    tvMode: false, tvPage: 0, tvWasFullscreen: false, tvReturnScroll: 0,
  };
  let tvClockTimer = null, tvPageTimer = null, tvRenderedDate = '';

  const $app = document.getElementById('app');
  const esc = (s) => String(s == null ? '' : s)
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const canWrite = () => state.role === 'admin' || state.role === 'member';
  const isAdmin = () => state.role === 'admin';

  /* ---------------- Tema claro/escuro (preferência do aparelho) ----------------
     Padrão: escuro (visual aprovado). O index.html já aplica o tema salvo
     antes do CSS para não piscar; aqui só alternamos e salvamos. */
  const THEME_KEY = 'qd-theme';
  function currentTheme() {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }
  function applyTheme(theme, save) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = next === 'light' ? '#f4f5f7' : '#141414';
    if (save) {
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* sem salvar */ }
    }
    return next;
  }
  function storedTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch (e) { return 'dark'; }
  }
  function themeButtonHtml() {
    const light = currentTheme() === 'light';
    return '<button class="btn" data-act="toggle-theme" aria-pressed="' + light +
      '" aria-label="Alternar para tema ' + (light ? 'escuro' : 'claro') + '">' +
      (light ? '🌙 Escuro' : '☀️ Claro') + '</button>';
  }

  function currentIdentity() {
    if (state.mode === 'demo') {
      const member = state.members.find((m) => m.role === state.role) || state.members[0] || {};
      return { email: member.email || 'admin@exemplo.com', name: member.name || 'Admin (demo)' };
    }
    return {
      email: state.user ? (state.user.email || '').toLowerCase() : '',
      name: state.member ? (state.member.name || '') : '',
    };
  }
  function visibleDemands() {
    return state.demands.filter((d) => !state.hiddenDemandIds.has(String(d.id)));
  }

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
    // assignee guarda o SOLICITANTE (texto livre); created_by_* é quem
    // cadastrou (na demo, o papel correspondente, para o filtro Minhas).
    const mk = (id, title, requester, category, due, priority, notes, status, creator, extra) => Object.assign({
      id, title, assignee: requester, assignee_email: null, category,
      due_date: due, start_date: null, return_date: null,
      priority, notes: notes || null,
      status: status || 'open',
      created_by_name: creator ? creator.name : 'Demonstração',
      created_by_email: creator ? creator.email : null,
      created_at: new Date().toISOString(),
      completed_by_name: status === 'done' ? 'Demonstração' : null,
      completed_by_email: status === 'done' ? 'admin@exemplo.com' : null,
      completed_at: status === 'done' ? new Date().toISOString() : null,
    }, extra || {});
    const emDias = (n) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    };
    return [
      mk('d1', 'Férias', 'Gestor da obra', 'ferias', emDias(7), 'normal',
        null, 'open',
        { name: 'Admin (demo)', email: 'admin@exemplo.com' },
        { start_date: emDias(7), return_date: emDias(27) }),
      mk('d2', 'Manutenção do caminhão', 'Encarregado da frente', 'manutencao', emDias(1),
        'urgent', null, 'in_progress',
        { name: 'Membro (demo)', email: 'membro@exemplo.com' }),
      mk('d3', 'Equipe em outro local', 'Engenheiro da obra', 'equipe', emDias(3),
        'normal', null, 'waiting',
        { name: 'Membro (demo)', email: 'membro@exemplo.com' }),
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
        categories: state.customCategories,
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
    const [dRes, memRes, catRes] = await Promise.all([
      state.supabase.from('demands').select('*').order('due_date', { ascending: true, nullsFirst: false }),
      state.supabase.from('members').select('*').order('email'),
      state.supabase.from('categories').select('name').order('name'),
    ]);
    if (dRes.error) state.error = 'Erro ao carregar demandas: ' + dRes.error.message;
    state.demands = dRes.data || [];
    state.members = memRes.data || [];
    // Publicar o site antes do SQL é seguro: sem a tabela categories,
    // o quadro segue só com as categorias fixas, sem mostrar erro.
    state.categoriesAvailable = !catRes.error;
    state.customCategories = catRes.error
      ? [] : (catRes.data || []).map((c) => c.name).filter(Boolean);
    if (!allCategories().some(([key]) => key === state.category)) {
      state.category = 'todos';
    }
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => loadRemoteQuiet())
      .subscribe();
  }
  let reloadTimer = null;
  function loadRemoteQuiet() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      const [dRes, memRes, catRes] = await Promise.all([
        state.supabase.from('demands').select('*').order('due_date', { ascending: true, nullsFirst: false }),
        state.supabase.from('members').select('*').order('email'),
        state.supabase.from('categories').select('name').order('name'),
      ]);
      if (!dRes.error) state.demands = dRes.data || [];
      if (!memRes.error) state.members = memRes.data || [];
      if (!catRes.error) {
        state.categoriesAvailable = true;
        state.customCategories = (catRes.data || []).map((c) => c.name).filter(Boolean);
        if (!allCategories().some(([key]) => key === state.category)) {
          state.category = 'todos';
        }
      }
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
        const identity = currentIdentity();
        state.demands.unshift(Object.assign({
          id: 'd' + Date.now(), status: 'open',
          created_by_name: identity.name, created_by_email: identity.email,
          created_at: new Date().toISOString(),
          completed_by_name: null, completed_by_email: null, completed_at: null,
        }, payload));
      }
      demoSave(); closeModal(); render(); return;
    }
    const creating = !state.editing;
    let res;
    if (state.editing) {
      res = await state.supabase.from('demands').update(payload).eq('id', state.editing);
    } else {
      res = await state.supabase.from('demands').insert(Object.assign({}, payload, {
        created_by_email: (state.user.email || '').toLowerCase(),
        created_by_name: state.member.name || state.user.email,
      })).select('id').single();
    }
    if (res.error) { alert('Não foi possível salvar: ' + res.error.message); return; }
    // Aviso de nova demanda para todos os aparelhos inscritos (inclusive
    // quem criou). Não bloqueia a tela: se o push falhar, a demanda já
    // está salva e nada muda para quem cadastrou.
    if (creating && res.data && res.data.id) notifyNewDemand(res.data.id);
    closeModal(); await loadRemoteQuiet();
  }

  // Chama a Edge Function push-alerts (slot 'created') sem travar a UX.
  // A função confere o usuário logado e avisa todos os aparelhos inscritos.
  function notifyNewDemand(demandId) {
    try {
      Promise.resolve(state.supabase.functions.invoke('push-alerts', {
        body: { slot: 'created', demand_id: demandId },
      })).then((res) => {
        if (res && res.error) console.warn('Aviso de nova demanda não enviado:', res.error);
      }, (e) => console.warn('Aviso de nova demanda não enviado:', e));
    } catch (e) {
      console.warn('Aviso de nova demanda não enviado:', e);
    }
  }

  function showToast(message, undo) {
    const toast = { id: 't' + Date.now() + '-' + Math.random().toString(36).slice(2), message, undo };
    toast.timer = setTimeout(() => dismissToast(toast.id), 6500);
    state.toasts.push(toast);
    render();
    return toast;
  }
  function dismissToast(id) {
    const toast = state.toasts.find((t) => t.id === id);
    if (toast) clearTimeout(toast.timer);
    state.toasts = state.toasts.filter((t) => t.id !== id);
    render();
  }
  function toastsHtml() {
    if (!state.toasts.length) return '';
    return '<div class="toasts" aria-live="polite">' + state.toasts.map((toast) =>
      '<div class="toast"><span>' + esc(toast.message) + '</span>' +
      (toast.undo ? '<button type="button" class="toast-undo" data-undo="' +
        esc(toast.id) + '">Desfazer</button>' : '') + '</div>').join('') + '</div>';
  }

  function statusPatch(status) {
    if (status === 'done') {
      const identity = currentIdentity();
      return {
        status: 'done', completed_at: new Date().toISOString(),
        completed_by_name: identity.name || identity.email,
        completed_by_email: identity.email || null,
      };
    }
    return { status, completed_at: null, completed_by_name: null, completed_by_email: null };
  }

  async function applyDemandPatch(id, patch) {
    const demand = state.demands.find((d) => String(d.id) === String(id));
    if (!demand) return false;
    const previous = {
      status: demand.status, completed_at: demand.completed_at || null,
      completed_by_name: demand.completed_by_name || null,
      completed_by_email: demand.completed_by_email || null,
    };
    Object.assign(demand, patch);
    if (state.mode === 'demo') { demoSave(); render(); return true; }
    render();
    const { error } = await state.supabase.from('demands').update(patch).eq('id', id);
    if (error) {
      const current = state.demands.find((d) => String(d.id) === String(id));
      // Não sobrescreve uma alteração mais nova vinda pelo realtime.
      if (current && current.status === patch.status) Object.assign(current, previous);
      render();
      alert('Não foi possível atualizar: ' + error.message);
      return false;
    }
    loadRemoteQuiet();
    return true;
  }

  async function setDemandStatus(d, status) {
    if (!d || d.status === status || !STATUSES[status]) return;
    const previous = {
      status: d.status, completed_at: d.completed_at || null,
      completed_by_name: d.completed_by_name || null,
      completed_by_email: d.completed_by_email || null,
    };
    const ok = await applyDemandPatch(d.id, statusPatch(status));
    if (!ok) return;
    showToast(status === 'done'
      ? 'Demanda concluída.'
      : 'Status alterado para ' + STATUSES[status] + '.', async () => {
        await applyDemandPatch(d.id, previous);
      });
  }

  function scheduleDelete(d) {
    const key = String(d.id);
    if (state.pendingDeletes.has(key)) return;
    state.hiddenDemandIds.add(key);
    const pending = { demand: d, timer: null, toastId: null };
    state.pendingDeletes.set(key, pending);
    const toast = showToast('Demanda apagada.', () => {
      clearTimeout(pending.timer);
      state.pendingDeletes.delete(key);
      state.hiddenDemandIds.delete(key);
      render();
    });
    pending.toastId = toast.id;
    pending.timer = setTimeout(() => commitDelete(key), 6500);
  }

  async function commitDelete(key) {
    const pending = state.pendingDeletes.get(key);
    if (!pending) return;
    state.pendingDeletes.delete(key);
    if (pending.toastId) {
      const toast = state.toasts.find((t) => t.id === pending.toastId);
      if (toast) clearTimeout(toast.timer);
      state.toasts = state.toasts.filter((t) => t.id !== pending.toastId);
    }
    if (state.mode === 'demo') {
      state.demands = state.demands.filter((d) => String(d.id) !== key);
      state.hiddenDemandIds.delete(key);
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('demands').delete().eq('id', pending.demand.id);
    state.hiddenDemandIds.delete(key);
    if (error) {
      render();
      alert('Não foi possível apagar: ' + error.message);
      loadRemoteQuiet();
      return;
    }
    state.demands = state.demands.filter((d) => String(d.id) !== key);
    render();
    loadRemoteQuiet();
  }

  /* ---------------- Categorias personalizadas (admin) ---------------- */
  function resetInlineCategory() {
    state.formCategoryCreating = false;
    state.formCategoryDraft = '';
    state.formCategoryPrevious = '';
    state.formCategoryError = '';
  }

  // Criação compartilhada entre Configurações e o formulário da demanda.
  // Retorna { name } ou { error } sem fechar/trocar a tela atual.
  async function createCategory(rawName) {
    if (!isAdmin()) return { error: 'Só o Admin pode criar categorias.' };
    const result = validateCategoryName(rawName);
    if (result.error) return result;
    if (state.mode === 'demo') {
      state.customCategories.push(result.name);
      demoSave();
      return result;
    }
    if (!state.categoriesAvailable) {
      return { error: 'As categorias personalizadas ainda não foram liberadas no banco. ' +
        'Rode o SQL 13-categorias-personalizadas.sql no Supabase e tente de novo.' };
    }
    const { error } = await state.supabase.from('categories').insert({
      name: result.name,
      created_by_email: (state.user.email || '').toLowerCase(),
    });
    if (error) {
      return { error: 'Não foi possível criar a categoria: ' + error.message };
    }
    state.customCategories.push(result.name);
    return result;
  }

  async function addCategory(rawName) {
    const result = await createCategory(rawName);
    if (result.error) { alert(result.error); return; }
    state.categoryDraft = '';
    render();
    const input = document.getElementById('cat-name');
    if (input) input.focus();
    if (state.mode !== 'demo') loadRemoteQuiet();
  }

  async function addInlineCategory() {
    if (!isAdmin() || !state.formCategoryCreating) return;
    captureDemandForm();
    const input = document.getElementById('f-new-category');
    if (input) state.formCategoryDraft = input.value;
    const result = await createCategory(state.formCategoryDraft);
    if (result.error) {
      state.formCategoryError = result.error;
      render();
      const again = document.getElementById('f-new-category');
      if (again) { again.focus(); again.select(); }
      return;
    }
    resetInlineCategory();
    if (!state.formDraft) state.formDraft = {};
    state.formDraft.category = result.name;
    render();
    const select = document.getElementById('f-category');
    if (select) select.focus();
    if (state.mode !== 'demo') loadRemoteQuiet();
  }

  function cancelInlineCategory() {
    captureDemandForm();
    const previous = state.formCategoryPrevious ||
      (state.formDraft && state.formDraft.category) || 'outro';
    resetInlineCategory();
    if (!state.formDraft) state.formDraft = {};
    state.formDraft.category = previous;
    render();
    const select = document.getElementById('f-category');
    if (select) select.focus();
  }

  async function deleteCategory(name) {
    if (!isAdmin()) return;
    if (!confirm('Excluir a categoria "' + name + '"?\n\n' +
      'As demandas dessa categoria NÃO serão apagadas: elas passam a ' +
      'aparecer só em TODOS, até serem editadas para outra categoria.')) return;
    if (state.mode === 'demo') {
      state.customCategories = state.customCategories.filter((c) => c !== name);
      if (state.category === name) state.category = 'todos';
      demoSave(); render(); return;
    }
    const { error } = await state.supabase.from('categories').delete().eq('name', name);
    if (error) {
      alert('Não foi possível excluir a categoria: ' + error.message);
      return;
    }
    state.customCategories = state.customCategories.filter((c) => c !== name);
    if (state.category === name) state.category = 'todos';
    render();
    loadRemoteQuiet();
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
    else alert('Notificações ativadas neste aparelho. Você receberá o aviso de nova demanda e os alertas das 17h e das 7h.');
  }

  /* ---------------- Modo TV (somente leitura) ---------------- */
  function clockSP() {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(new Date());
  }
  // Quantas demandas cabem por página conforme a tela (TV grande x celular).
  function tvPerPage() {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    if (w < 700) return 4;
    if (h >= 900 && w >= 1400) return 6;
    return 4;
  }
  function tvPageCount() {
    return A.tvPages(visibleDemands(), todaySP(), tvPerPage()).length;
  }
  function enterTvMode() {
    state.tvReturnScroll = window.scrollY || 0;
    state.tvMode = true;
    state.tvPage = 0;
    state.modal = null;
    render();
    // Tela cheia é um bônus: se o navegador negar, o Modo TV segue normal.
    const root = document.documentElement;
    if (root.requestFullscreen && !document.fullscreenElement) {
      try {
        const p = root.requestFullscreen();
        if (p && p.catch) p.catch(() => { /* segue sem fullscreen */ });
      } catch (e) { /* segue sem fullscreen */ }
    }
    const exitBtn = document.querySelector('[data-act="exit-tv"]');
    if (exitBtn) exitBtn.focus();
  }
  function exitTvMode() {
    if (!state.tvMode) return;
    state.tvMode = false;
    state.tvPage = 0;
    const wasFullscreen = state.tvWasFullscreen;
    state.tvWasFullscreen = false;
    stopTvTimers();
    if (wasFullscreen && document.fullscreenElement && document.exitFullscreen) {
      try {
        const p = document.exitFullscreen();
        if (p && p.catch) p.catch(() => { /* já saiu */ });
      } catch (e) { /* já saiu */ }
    }
    render(); // filtro/busca não foram tocados: volta exatamente como estava
    window.scrollTo(0, state.tvReturnScroll || 0);
    const btn = document.querySelector('[data-act="open-tv"]');
    if (btn) btn.focus();
  }
  function stopTvTimers() {
    if (tvClockTimer) clearInterval(tvClockTimer);
    if (tvPageTimer) clearInterval(tvPageTimer);
    tvClockTimer = null;
    tvPageTimer = null;
  }
  // Relógio a cada segundo (só mexe no texto, sem redesenhar a tela) e
  // alternância de página a cada 10s quando há mais de uma página.
  function syncTvTimers() {
    stopTvTimers();
    if (!state.tvMode) return;
    tvClockTimer = setInterval(() => {
      const el = document.getElementById('tv-clock');
      if (el) el.textContent = clockSP();
      if (todaySP() !== tvRenderedDate) render(); // virou o dia: reagrupa
    }, 1000);
    if (tvPageCount() > 1) {
      tvPageTimer = setInterval(() => {
        state.tvPage = (state.tvPage + 1) % tvPageCount();
        render();
      }, 10000);
    }
  }
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
      if (state.tvMode) state.tvWasFullscreen = true;
    } else if (state.tvMode && state.tvWasFullscreen) {
      // Esc (ou gesto) saiu da tela cheia: sai do Modo TV junto, sem prender.
      state.tvWasFullscreen = false;
      exitTvMode();
    }
  });
  let tvResizeTimer = null;
  window.addEventListener('resize', () => {
    if (!state.tvMode) return;
    clearTimeout(tvResizeTimer);
    tvResizeTimer = setTimeout(() => { if (state.tvMode) render(); }, 250);
  });

  function tvCardHtml(d, today, groupKey) {
    const status = STATUSES[d.status] ? d.status : 'open';
    const vacation = A.vacationLabel(d);
    const due = vacation
      ? vacation + ' · ' + A.dueLabel(d, today)
      : d.due_date
        ? A.dueLabel(d, today) + ' · ' + fmtDate(d.due_date)
        : 'sem prazo';
    const color = A.deadlineColor(d, today);
    return '<article class="tv-card deadline-' + color +
      (groupKey === 'critical' ? ' critical' : '') + '">' +
      '<h3>' + esc(d.title) + '</h3>' +
      '<div class="tv-meta">' +
      (d.priority === 'urgent' ? '<span class="tv-urgent">🚨 URGENTE</span>' : '') +
      (status === 'in_progress' || status === 'waiting'
        ? '<span class="status-chip status-' + status + '">' + STATUSES[status] + '</span>' : '') +
      '<span class="tv-due deadline-' + color + '">' +
        esc(due.charAt(0).toUpperCase() + due.slice(1)) + '</span>' +
      (d.assignee ? '<span class="tv-assignee">Solicitante: ' + esc(d.assignee) + '</span>' : '') +
      '</div></article>';
  }

  function tvHtml() {
    const today = todaySP();
    tvRenderedDate = today;
    const demands = visibleDemands();
    const sum = A.summarize(demands, today);
    const pages = A.tvPages(demands, today, tvPerPage());
    if (state.tvPage >= pages.length) state.tvPage = 0;
    const page = pages[state.tvPage];
    let html = '<main class="tv-wrap">' +
      '<header class="tv-header"><div class="tv-heading">' +
      '<h1 class="title tv-title">Quadro de Demandas</h1>' +
      '<p class="tv-date">' + esc(longDate()) + '</p></div>' +
      '<div class="tv-clock" id="tv-clock" aria-label="Hora atual">' + esc(clockSP()) + '</div>' +
      '<button class="btn tv-exit" data-act="exit-tv">✕ Sair do Modo TV</button></header>' +
      '<section class="tv-counters" aria-label="Resumo">' +
      '<span class="tv-counter critical"><b>' + sum.overdue + '</b> Atrasadas</span>' +
      '<span class="tv-counter critical"><b>' + sum.urgentOpen + '</b> Urgentes</span>' +
      '<span class="tv-counter today"><b>' + sum.dueToday + '</b> Vencem hoje</span>' +
      '<span class="tv-counter"><b>' + sum.open + '</b> Em aberto</span></section>';
    if (!sum.open) {
      html += '<div class="tv-empty"><div class="tv-empty-icon">✅</div>' +
        '<h2>Nenhuma demanda pendente</h2>' +
        '<p>Tudo concluído por aqui. Novas demandas aparecem nesta tela automaticamente.</p></div>';
    } else {
      html += page.map((group) =>
        '<section class="tv-group tv-group-' + group.key + '">' +
        '<h2>' + (group.key === 'critical' ? '⚠️ ' : '') + esc(group.label) + '</h2>' +
        '<div class="tv-grid">' +
        group.items.map((d) => tvCardHtml(d, today, group.key)).join('') +
        '</div></section>').join('');
    }
    if (pages.length > 1) {
      html += '<footer class="tv-pages" aria-label="Página ' + (state.tvPage + 1) +
        ' de ' + pages.length + '">' +
        pages.map((_, i) => '<span class="tv-dot' + (i === state.tvPage ? ' active' : '') +
          '"></span>').join('') +
        '<span class="tv-page-label">Página ' + (state.tvPage + 1) + ' de ' +
        pages.length + '</span></footer>';
    }
    return html + '</main>';
  }

  /* ---------------- Render ---------------- */
  function closeModal() {
    state.modal = null; state.editing = null; state.formDraft = null;
    state.duplicating = false; resetInlineCategory(); render();
  }

  function captureDemandForm() {
    const form = document.getElementById('demand-form');
    if (!form) return;
    const get = (id) => {
      const el = document.getElementById(id);
      return el ? el.value : ((state.formDraft || {})[id] || '');
    };
    const inlineInput = document.getElementById('f-new-category');
    if (inlineInput) state.formCategoryDraft = inlineInput.value;
    state.formDraft = {
      title: get('f-title'),
      // Durante a criação inline, o select está na opção especial; o
      // rascunho guarda a categoria anterior até adicionar/cancelar.
      category: state.formCategoryCreating ||
          get('f-category') === NEW_CATEGORY_VALUE
        ? (state.formCategoryPrevious ||
          ((state.formDraft || {}).category) || 'outro')
        : get('f-category'),
      assignee: get('f-requester'),
      due_date: get('f-due'),
      start_date: get('f-start'),
      return_date: get('f-return'),
      notes: get('f-notes'),
    };
  }

  function cardHtml(d, today) {
    const color = A.deadlineColor(d, today);
    const write = canWrite();
    const status = STATUSES[d.status] ? d.status : 'open';
    const history = [];
    if (d.created_by_name) history.push('Criada por ' + esc(d.created_by_name) +
      (d.created_at ? ' em ' + fmtDateTime(d.created_at) : ''));
    if (d.status === 'done' && d.completed_by_name) {
      history.push('Concluída por ' + esc(d.completed_by_name) +
        (d.completed_at ? ' em ' + fmtDateTime(d.completed_at) : ''));
    }
    const statusButtons = ['open', 'in_progress', 'waiting'].map((key) =>
      '<button type="button" class="status-btn' + (status === key ? ' active' : '') +
      '" data-act="set-status" data-status="' + key + '" data-id="' + esc(d.id) + '"' +
      (status === key ? ' aria-pressed="true"' : '') + '>' + STATUSES[key] + '</button>').join('');
    return '<article class="card deadline-' + color +
      (d.status === 'done' ? ' done' : '') + '">' +
      '<div class="meta"><span class="chip">' + esc(categoryLabel(d.category)) + '</span>' +
      '<span class="status-chip status-' + status + '">' + STATUSES[status] + '</span>' +
      '<span class="due deadline-' + color + '">' +
      (A.vacationLabel(d) ? esc(A.dueLabel(d, today))
        : fmtDate(d.due_date) + ' · ' + esc(A.dueLabel(d, today))) + '</span>' +
      (d.priority === 'urgent' ? '<span class="urgent-tag">🚨 URGENTE</span>' : '') + '</div>' +
      '<h3>' + esc(d.title) + '</h3>' +
      (A.vacationLabel(d)
        ? '<p class="vacation-line">' + esc(A.vacationLabel(d)) + '</p>' : '') +
      (d.assignee ? '<p class="assignee">Solicitante: ' + esc(d.assignee) + '</p>' : '') +
      (d.notes ? '<p class="notes">' + esc(d.notes) + '</p>' : '') +
      (history.length ? '<p class="history">' + history.join(' · ') + '</p>' : '') +
      (write ? '<div class="status-actions" aria-label="Alterar status">' + statusButtons + '</div>' +
      '<div class="row">' +
        (d.status === 'done'
          ? '<button class="btn" data-act="reopen" data-id="' + esc(d.id) + '">Reabrir</button>'
          : '<button class="btn green" data-act="done" data-id="' + esc(d.id) + '">✓ Concluir</button>') +
        '<button class="btn" data-act="duplicate" data-id="' + esc(d.id) + '">Duplicar</button>' +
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
    const availableCategories = allCategories();
    // Categoria excluída/legada continua selecionável ao editar ou
    // duplicar, para salvar sem trocar a categoria sem querer.
    if (selectedCategory &&
        !availableCategories.some(([key]) => key === selectedCategory)) {
      availableCategories.push([selectedCategory,
        categoryLabel(selectedCategory) + ' (categoria excluída)']);
    }
    const creatingCategory = isAdmin() && state.formCategoryCreating;
    const catOptions = availableCategories.map(([key, label]) =>
      '<option value="' + esc(key) + '"' +
      (!creatingCategory && selectedCategory === key ? ' selected' : '') + '>' +
      esc(label) + '</option>').join('') +
      (isAdmin()
        ? '<option value="' + NEW_CATEGORY_VALUE + '"' +
          (creatingCategory ? ' selected' : '') + '>➕ Nova categoria…</option>'
        : '');
    const inlineCategoryHtml = creatingCategory
      ? '<div class="inline-category"><div class="field">' +
        '<label for="f-new-category">Nova categoria</label>' +
        '<input id="f-new-category" maxlength="40" value="' +
        esc(state.formCategoryDraft) +
        '" placeholder="Ex.: Sinalização horizontal"></div>' +
        (!state.categoriesAvailable && state.mode !== 'demo'
          ? '<div class="error">Categorias personalizadas ainda não liberadas ' +
            'no banco. Rode o SQL de categorias no Supabase para ativar.</div>'
          : '') +
        (state.formCategoryError
          ? '<div class="error" role="alert">' +
            esc(state.formCategoryError) + '</div>' : '') +
        '<div class="row"><button type="button" class="btn" ' +
        'data-act="cancel-inline-category">Cancelar</button>' +
        '<button type="button" class="btn primary" ' +
        'data-act="add-inline-category">Adicionar</button></div></div>'
      : '';
    // Solicitante: texto livre gravado na coluna `assignee`. Demandas
    // antigas mostram o valor atual do campo como solicitante.
    const requester = draft.assignee !== undefined
      ? draft.assignee : (d ? (d.assignee || '') : '');
    const dueValue = draft.due_date !== undefined ? draft.due_date : (d ? (d.due_date || '') : '');
    const isVacation = selectedCategory === 'ferias';
    // Férias antiga sem start_date: o prazo atual é o início sugerido;
    // o retorno nunca é inventado (abre vazio).
    const startValue = draft.start_date !== undefined
      ? draft.start_date
      : (d && d.start_date) || (isVacation ? dueValue : '');
    const returnValue = draft.return_date !== undefined
      ? draft.return_date : (d ? (d.return_date || '') : '');
    const today = todaySP();
    const quickDates = [
      ['0', 'Hoje', today], ['1', 'Amanhã', A.addDaysISO(today, 1)],
      ['7', 'Em 7 dias', A.addDaysISO(today, 7)], ['none', 'Sem prazo', ''],
    ].map(([key, label, value]) =>
      '<button type="button" class="quick-date' + (dueValue === value ? ' active' : '') +
      '" data-quick-date="' + key + '">' + label + '</button>').join('');
    return '<div class="modal-back" data-act="backdrop"><div class="modal" role="dialog">' +
      '<h2>' + (d ? 'Editar demanda' : state.duplicating ? 'Duplicar demanda' : 'Nova demanda') + '</h2>' +
      '<form id="demand-form">' +
      '<div class="field"><label for="f-title">Demanda *</label>' +
      '<input id="f-title" required maxlength="160" value="' + v('title') + '" placeholder="Ex.: Levar material para a frente"></div>' +
      '<div class="field"><label>Prioridade</label><div class="seg">' +
      '<button type="button" data-priority="urgent" class="' +
        (state.formPriority === 'urgent' ? 'sel-urgent' : '') + '">🚨 Urgente</button>' +
      '<button type="button" data-priority="normal" class="' +
        (state.formPriority === 'normal' ? 'sel-normal' : '') + '">Normal</button></div></div>' +
      '<div class="field"><label for="f-category">Categoria</label>' +
      '<select id="f-category" data-previous-category="' +
      esc(selectedCategory || 'outro') + '">' + catOptions + '</select>' +
      inlineCategoryHtml + '</div>' +
      '<div class="field"><label for="f-requester">Solicitante</label>' +
      '<input id="f-requester" maxlength="80" value="' + esc(requester) +
      '" placeholder="Quem solicitou? Ex.: Kleber, Eng. da obra…">' +
      '<p class="small">Quem pediu a demanda. Quem cadastrou fica registrado ' +
      'automaticamente pelo seu login.</p></div>' +
      (isVacation
        ? '<div class="field"><label for="f-start">Início das férias</label>' +
          '<input id="f-start" type="date" value="' + esc(startValue) + '">' +
          '<p class="small">O prazo do quadro acompanha o início das férias ' +
          '(é quando a ausência começa e o alerta principal dispara).</p></div>' +
          '<div class="field"><label for="f-return">Retorno</label>' +
          '<input id="f-return" type="date" value="' + esc(returnValue) + '">' +
          '<p class="small">Dia em que a pessoa volta ao trabalho. ' +
          'O quadro avisa na véspera (17h) e no dia (7h).</p></div>'
        : '<div class="field"><label for="f-due">Prazo</label>' +
          '<input id="f-due" type="date" value="' + esc(dueValue) + '">' +
          '<div class="quick-dates">' + quickDates + '</div></div>') +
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

  function categoriesSettingsHtml() {
    if (!isAdmin()) return '';
    const custom = allCategories()
      .filter(([key]) => !CATEGORIES[key])
      .map(([key]) => key);
    const rows = custom.length
      ? custom.map((name) =>
        '<div class="member-row category-row"><b>' + esc(name) + '</b>' +
        '<button type="button" class="btn danger-ghost" data-act="delete-category" data-id="' +
        esc(name) + '">Excluir</button></div>').join('')
      : '<p class="small">Nenhuma categoria personalizada ainda.</p>';
    return '<h3>Categorias</h3>' +
      '<p class="small">Crie categorias além das fixas aqui ou direto no ' +
      'formulário da demanda, em <b>➕ Nova categoria…</b>. Elas aparecem no ' +
      'formulário da demanda e na fileira de abas. Excluir uma categoria ' +
      'não apaga as demandas dela.</p>' +
      (!state.categoriesAvailable
        ? '<div class="error">Categorias personalizadas ainda não liberadas ' +
          'no banco. Rode o SQL de categorias no Supabase para ativar.</div>'
        : '') +
      rows +
      '<form id="category-form"><div class="field">' +
      '<label for="cat-name">Nova categoria</label>' +
      '<input id="cat-name" maxlength="40" value="' + esc(state.categoryDraft) +
      '" placeholder="Ex.: Sinalização horizontal"></div>' +
      '<div class="row"><button type="submit" class="btn primary">Adicionar categoria</button></div></form>';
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
      categoriesSettingsHtml() +
      '<h3>Notificações push</h3>' +
      '<p class="small">Ative neste aparelho para receber o aviso de <b>nova demanda</b> ' +
      'assim que alguém cadastrar, além dos alertas das 17h (demandas de amanhã) ' +
      'e das 7h (demandas de hoje + urgentes atrasadas), mesmo sem abrir o quadro.</p>' +
      '<div class="row"><button class="btn" data-act="enable-push">Ativar notificações neste aparelho</button>' +
      '<button class="btn primary" data-act="close-modal">Fechar</button></div>' +
      '</div></div>';
  }

  function render() {
    if (state.tvMode && (state.loading ||
        (state.mode === 'supabase' && (!state.user || state.blocked)))) {
      state.tvMode = false;
      stopTvTimers();
    }
    if (state.modal === 'form') captureDemandForm();
    if (state.modal === 'settings') {
      const catInput = document.getElementById('cat-name');
      if (catInput) state.categoryDraft = catInput.value;
    }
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
        '<p style="margin:14px 0 0">' + themeButtonHtml() + '</p>' +
        '</div></div>';
      return;
    }
    if (state.mode === 'supabase' && state.blocked) {
      $app.innerHTML = '<div class="center-screen"><div class="login-card">' +
        '<h1 class="title">Quadro de Demandas</h1>' +
        '<p>A conta <b>' + esc(state.user.email) + '</b> ainda não está na lista de acesso da equipe. ' +
        'Peça ao administrador para cadastrar este e-mail.</p>' +
        '<button class="btn" data-act="logout">Sair e trocar de conta</button>' +
        '<p style="margin:14px 0 0">' + themeButtonHtml() + '</p></div></div>';
      return;
    }

    if (state.tvMode) {
      const exitHadFocus = document.activeElement &&
        document.activeElement.dataset &&
        document.activeElement.dataset.act === 'exit-tv';
      $app.innerHTML = tvHtml();
      syncTvTimers();
      if (exitHadFocus) {
        const exitBtn = document.querySelector('[data-act="exit-tv"]');
        if (exitBtn) exitBtn.focus();
      }
      return;
    }

    const demands = visibleDemands();
    const identity = currentIdentity();
    const sum = A.summarize(demands, today);
    const band = A.alertBand(demands, today);
    const nextInfo = A.nextDeadlineInfo(demands, today);
    const next = nextInfo ? nextInfo.demand : null;
    const list = A.filterDemands(demands, state.filter, today, state.search,
      identity, state.category);
    const counts = {};
    FILTERS.forEach(([key]) => {
      counts[key] = A.filterDemands(demands, key, today, '', identity).length;
    });
    // Contador de cada categoria dentro da aba atual (TODOS = total da aba),
    // para a fileira acompanhar a aba escolhida. Busca não entra, igual às abas.
    const categoryCounts = {};
    const currentCategoryFilters = categoryFilters();
    currentCategoryFilters.forEach(([key]) => {
      categoryCounts[key] = A.filterDemands(demands, state.filter, today, '',
        identity, key).length;
    });

    let html = '<main class="wrap">' +
      '<div class="topbar"><div><h1 class="title">Quadro de Demandas</h1>' +
      '<p class="date-line">' + esc(longDate()) + '</p></div>' +
      '<div class="actions">' +
      themeButtonHtml() +
      '<button class="btn" data-act="open-tv">📺 Modo TV</button>' +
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
      '</section>' +
      '<p class="deadline-legend" aria-label="Legenda da cor da borda dos cards">' +
      '<span><i class="dot red"></i> vencido/hoje</span>' +
      '<span><i class="dot yellow"></i> até 3 dias</span>' +
      '<span><i class="dot green"></i> falta tempo</span>' +
      '<span><i class="dot gray"></i> sem prazo</span></p>';

    if (next) {
      html += '<p class="next-deadline">Próximo prazo: <b>' + esc(next.title) + '</b> — ' +
        fmtDate(nextInfo.event.date) + ' (' + esc(A.dueLabel(next, today)) + ')' +
        (A.vacationLabel(next) ? ' · ' + esc(A.vacationLabel(next)) : '') + '</p>';
    }

    if (band.length) {
      html += '<section class="alert-band"><h2>⚠️ Não esquecer</h2><ul>' +
        band.map((d) => '<li><b>' + esc(d.title) + '</b> ' + esc(A.alertBandLabel(d, today)) +
          (d.assignee ? ' · Solicitante: ' + esc(d.assignee) : '') +
          (d.priority === 'urgent' ? ' <span class="urgent-tag">🚨 URGENTE</span>' : '') +
          '</li>').join('') + '</ul></section>';
    }

    html += '<nav class="filters">' + FILTERS.map(([key, label]) =>
      '<button class="pill' + (state.filter === key ? ' active' : '') +
      '" data-filter="' + key + '">' + label + ' (' + counts[key] + ')</button>').join('') +
      '</nav>' +
      '<nav class="filters categories" aria-label="Filtrar por categoria">' +
      currentCategoryFilters.map(([key, label]) =>
        '<button class="pill cat-pill' + (state.category === key ? ' active' : '') +
        '" data-category="' + esc(key) + '" aria-pressed="' +
        (state.category === key) + '">' + esc(label) + ' (' +
        categoryCounts[key] + ')</button>').join('') +
      '</nav>' +
      '<input class="search" id="search" type="search" placeholder="Buscar demanda, solicitante…" value="' +
      esc(state.search) + '">';

    const sectionLabel = FILTERS.find(([k]) => k === state.filter)[1];
    const selectedCategoryLabel = state.category !== 'todos'
      ? categoryLabel(state.category) : '';
    html += '<h2 class="section-title">' + sectionLabel +
      (selectedCategoryLabel ? ' · ' + esc(selectedCategoryLabel) : '') +
      ' <span>' + list.length + '</span></h2>';
    if (list.length) {
      html += '<section class="grid">' +
        list.map((d) => cardHtml(d, today)).join('') + '</section>';
    } else if (selectedCategoryLabel || state.search.trim()) {
      html += '<div class="empty">Nenhuma demanda' +
        (selectedCategoryLabel ? ' de ' + esc(selectedCategoryLabel) : '') +
        ' em ' + esc(sectionLabel) +
        (state.search.trim() ? ' para essa busca' : '') + '.' +
        (selectedCategoryLabel ? ' Toque em <b>TODOS</b> para ver tudo junto.' : '') +
        '</div>';
    } else {
      html += '<div class="empty">Nenhuma demanda aqui.</div>';
    }

    if (!canWrite()) {
      html += '<p class="small" style="margin-top:14px">Você está como visualizador: pode acompanhar o quadro, sem alterar nada.</p>';
    }
    html += '</main>';
    if (canWrite()) html += '<button class="fab" data-act="new">＋ Nova demanda</button>';
    if (state.modal === 'form') html += formModalHtml();
    if (state.modal === 'members') html += membersModalHtml();
    if (state.modal === 'settings') html += settingsModalHtml();
    html += toastsHtml();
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
    const categoryEl = document.getElementById('f-category');
    if (categoryEl) categoryEl.addEventListener('change', () => {
      const previous = categoryEl.dataset.previousCategory ||
        (state.formDraft && state.formDraft.category) || 'outro';
      // Trocar a categoria mostra/esconde início e retorno sem apagar
      // o que já foi preenchido (o rascunho é capturado no render).
      captureDemandForm();
      if (categoryEl.value === NEW_CATEGORY_VALUE && isAdmin()) {
        state.formCategoryCreating = true;
        state.formCategoryDraft = '';
        state.formCategoryPrevious = previous;
        state.formCategoryError = '';
        if (!state.formDraft) state.formDraft = {};
        state.formDraft.category = previous;
        render();
        const input = document.getElementById('f-new-category');
        if (input) input.focus();
        return;
      }
      resetInlineCategory();
      if (state.formDraft) {
        state.formDraft.category = categoryEl.value;
        // Ao virar férias, o prazo já digitado vira o início sugerido.
        if (categoryEl.value === 'ferias' && !state.formDraft.start_date) {
          state.formDraft.start_date = state.formDraft.due_date || '';
        }
      }
      render();
    });
    const inlineCategoryInput = document.getElementById('f-new-category');
    if (inlineCategoryInput) {
      inlineCategoryInput.addEventListener('input', () => {
        state.formCategoryDraft = inlineCategoryInput.value;
      });
      inlineCategoryInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          addInlineCategory();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          cancelInlineCategory();
        }
      });
    }
    if (form) form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (state.formCategoryCreating) {
        state.formCategoryError =
          'Adicione a nova categoria ou cancele antes de salvar a demanda.';
        captureDemandForm();
        render();
        const input = document.getElementById('f-new-category');
        if (input) input.focus();
        return;
      }
      const requesterEl = document.getElementById('f-requester');
      const category = document.getElementById('f-category').value;
      const vacation = category === 'ferias';
      const startEl = document.getElementById('f-start');
      const returnEl = document.getElementById('f-return');
      const startDate = vacation && startEl ? (startEl.value || null) : null;
      const returnDate = vacation && returnEl ? (returnEl.value || null) : null;
      if (vacation && startDate && returnDate && returnDate < startDate) {
        alert('A data de retorno não pode ser antes do início das férias. ' +
          'Confira as datas e salve de novo.');
        return;
      }
      saveDemand({
        title: document.getElementById('f-title').value.trim(),
        category,
        priority: state.formPriority,
        // Solicitante (texto livre) na coluna assignee; assignee_email
        // sempre null para não manter vínculo antigo de responsável.
        assignee: requesterEl && requesterEl.value.trim()
          ? requesterEl.value.trim() : null,
        assignee_email: null,
        // Em férias o prazo principal é o início; fora de férias as
        // datas de férias são limpas.
        due_date: vacation ? startDate
          : (document.getElementById('f-due').value || null),
        start_date: startDate,
        return_date: returnDate,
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
    const catForm = document.getElementById('category-form');
    if (catForm) catForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      state.categoryDraft = document.getElementById('cat-name').value;
      addCategory(state.categoryDraft);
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
    const undoBtn = ev.target.closest('[data-undo]');
    if (undoBtn) {
      const toast = state.toasts.find((t) => t.id === undoBtn.dataset.undo);
      if (toast && toast.undo) {
        dismissToast(toast.id);
        await toast.undo();
      }
      return;
    }
    const quickDateBtn = ev.target.closest('[data-quick-date]');
    if (quickDateBtn) {
      const due = document.getElementById('f-due');
      if (due) {
        due.value = quickDateBtn.dataset.quickDate === 'none'
          ? '' : A.addDaysISO(todaySP(), Number(quickDateBtn.dataset.quickDate));
        document.querySelectorAll('[data-quick-date]').forEach((button) =>
          button.classList.toggle('active', button === quickDateBtn));
      }
      return;
    }
    const filterBtn = ev.target.closest('[data-filter]');
    if (filterBtn) {
      state.filter = filterBtn.dataset.filter; // mantém a categoria escolhida
      render();
      const again = document.querySelector(
        '[data-filter="' + state.filter + '"]');
      if (again) again.focus();
      return;
    }
    const categoryBtn = ev.target.closest('[data-category]');
    if (categoryBtn) {
      state.category = categoryBtn.dataset.category; // mantém a aba atual
      render();
      const again = Array.from(document.querySelectorAll('[data-category]'))
        .find((button) => button.dataset.category === state.category);
      if (again) again.focus();
      return;
    }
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
    if (act === 'new') {
      state.editing = null; state.formPriority = 'normal'; state.formDraft = null;
      state.duplicating = false; resetInlineCategory();
      state.modal = 'form'; render();
    }
    else if (act === 'edit' && demand) {
      state.editing = demand.id; state.formPriority = demand.priority;
      state.formDraft = null; state.duplicating = false; resetInlineCategory();
      state.modal = 'form'; render();
    }
    else if (act === 'duplicate' && demand) {
      state.editing = null; state.duplicating = true; state.formPriority = demand.priority;
      state.formDraft = {
        title: demand.title || '', category: demand.category || 'outro',
        assignee: demand.assignee || '', due_date: demand.due_date || '',
        start_date: demand.start_date ||
          (demand.category === 'ferias' ? (demand.due_date || '') : ''),
        return_date: demand.return_date || '',
        notes: demand.notes || '',
      };
      resetInlineCategory(); state.modal = 'form'; render();
    }
    else if (act === 'set-status' && demand) setDemandStatus(demand, btn.dataset.status);
    else if (act === 'done' && demand) setDemandStatus(demand, 'done');
    else if (act === 'reopen' && demand) setDemandStatus(demand, 'open');
    else if (act === 'delete' && demand) scheduleDelete(demand);
    else if (act === 'toggle-theme') {
      applyTheme(currentTheme() === 'light' ? 'dark' : 'light', true);
      render(); // atualiza o rótulo do botão; o tema já trocou na hora
      const again = document.querySelector('[data-act="toggle-theme"]');
      if (again) again.focus();
    }
    else if (act === 'open-tv') enterTvMode();
    else if (act === 'exit-tv') exitTvMode();
    else if (act === 'open-members') { state.modal = 'members'; render(); }
    else if (act === 'open-settings') { state.modal = 'settings'; render(); }
    else if (act === 'close-modal') closeModal();
    else if (act === 'backdrop' && ev.target === btn) closeModal();
    else if (act === 'remove-member') removeMember(id);
    else if (act === 'add-inline-category') addInlineCategory();
    else if (act === 'cancel-inline-category') cancelInlineCategory();
    else if (act === 'delete-category') deleteCategory(id);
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

  // Garante o tema salvo mesmo se o script do index.html não rodou
  // (ex.: página antiga em cache); sem salvar de novo.
  applyTheme(storedTheme(), false);

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* PWA opcional */ });
  }

  if (state.mode === 'demo') {
    const saved = demoLoad();
    state.role = saved.role || 'admin';
    state.demands = (saved.demands || []).map((d) =>
      Object.assign({ assignee_email: null, start_date: null, return_date: null }, d));
    state.members = saved.members || [];
    state.customCategories = Array.isArray(saved.categories)
      ? saved.categories.filter((name) => typeof name === 'string') : [];
    state.categoriesAvailable = true;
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
