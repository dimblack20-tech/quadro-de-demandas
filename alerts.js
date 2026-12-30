// Regras de prazo/alerta do Quadro de Demandas.
// Usado no navegador (window.QDAlerts) e nos testes em Node (module.exports).
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.QDAlerts = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function parseDate(value) {
    if (!value) return null;
    const m = String(value).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  }

  // Dias de `today` até `dueDate` (negativo = atrasada). null sem prazo válido.
  function daysUntil(dueDate, today) {
    const due = parseDate(dueDate);
    const now = parseDate(today);
    if (due === null || now === null) return null;
    return Math.round((due - now) / 86400000);
  }

  // 'overdue' | 'today' | 'soon' | 'none'
  // Urgente alerta a partir de 3 dias antes; normal, 1 dia antes.
  function alertLevel(demand, today) {
    if (!demand || demand.status === 'done') return 'none';
    const days = daysUntil(demand.due_date, today);
    if (days === null) return 'none';
    if (days < 0) return 'overdue';
    if (days === 0) return 'today';
    const window = demand.priority === 'urgent' ? 3 : 1;
    return days <= window ? 'soon' : 'none';
  }

  const OPEN_STATUSES = ['open', 'in_progress', 'waiting'];

  function isOpen(d) { return !!d && OPEN_STATUSES.includes(d.status || 'open'); }

  function normalizeIdentity(value) {
    return String(value || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  // "Minhas demandas": assignee_email é a fonte confiável. Em registros
  // antigos (sem assignee_email), aceita o texto livre igual ao e-mail ou
  // ao nome da pessoa logada.
  function isMine(demand, identity) {
    if (!isOpen(demand) || !identity) return false;
    const email = normalizeIdentity(identity.email);
    const assigneeEmail = normalizeIdentity(demand.assignee_email);
    if (assigneeEmail) return !!email && assigneeEmail === email;
    const assignee = normalizeIdentity(demand.assignee);
    if (!assignee) return false;
    return assignee === email || assignee === normalizeIdentity(identity.name);
  }

  function addDaysISO(isoDate, days) {
    const base = parseDate(isoDate);
    if (base === null) return '';
    return new Date(base + days * 86400000).toISOString().slice(0, 10);
  }

  function summarize(demands, today) {
    const open = demands.filter(isOpen);
    return {
      open: open.length,
      overdue: open.filter((d) => alertLevel(d, today) === 'overdue').length,
      urgentOpen: open.filter((d) => d.priority === 'urgent').length,
      dueToday: open.filter((d) => daysUntil(d.due_date, today) === 0).length,
      done: demands.length - open.length,
    };
  }

  // Demandas da faixa "Não esquecer": atrasadas, de hoje e em janela de alerta.
  function alertBand(demands, today) {
    return demands
      .filter((d) => isOpen(d) && alertLevel(d, today) !== 'none')
      .sort((a, b) => compareDemands(a, b, today));
  }

  function nextDeadline(demands, today) {
    const future = demands
      .filter((d) => isOpen(d) && daysUntil(d.due_date, today) !== null && daysUntil(d.due_date, today) >= 0)
      .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
    return future[0] || null;
  }

  const LEVEL_ORDER = { overdue: 0, today: 1, soon: 2, none: 3 };

  function compareDemands(a, b, today) {
    const la = LEVEL_ORDER[alertLevel(a, today)];
    const lb = LEVEL_ORDER[alertLevel(b, today)];
    if (la !== lb) return la - lb;
    const pa = a.priority === 'urgent' ? 0 : 1;
    const pb = b.priority === 'urgent' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const da = a.due_date || '9999-12-31';
    const db = b.due_date || '9999-12-31';
    if (da !== db) return String(da).localeCompare(String(db));
    return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
  }

  // filter: abertas | minhas | urgentes | atrasadas | hoje | proximos7 | concluidas
  // identity (opcional): { email, name } da pessoa logada, para "minhas".
  function filterDemands(demands, filter, today, search, identity) {
    const q = String(search || '').trim().toLowerCase();
    let list = demands.slice();
    if (filter === 'concluidas') list = list.filter((d) => d.status === 'done');
    else list = list.filter(isOpen);
    if (filter === 'minhas') list = list.filter((d) => isMine(d, identity));
    if (filter === 'urgentes') list = list.filter((d) => d.priority === 'urgent');
    if (filter === 'atrasadas') list = list.filter((d) => alertLevel(d, today) === 'overdue');
    if (filter === 'hoje') list = list.filter((d) => daysUntil(d.due_date, today) === 0);
    if (filter === 'proximos7') {
      list = list.filter((d) => {
        const days = daysUntil(d.due_date, today);
        return days !== null && days >= 0 && days <= 7;
      });
    }
    if (q) {
      list = list.filter((d) =>
        [d.title, d.assignee, d.assignee_email, d.notes, d.category]
          .filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    return list.sort((a, b) => compareDemands(a, b, today));
  }

  function dueLabel(demand, today) {
    const days = daysUntil(demand.due_date, today);
    if (days === null) return 'sem prazo';
    if (demand.status === 'done') return 'concluída';
    if (days < -1) return 'atrasada há ' + Math.abs(days) + ' dias';
    if (days === -1) return 'atrasada desde ontem';
    if (days === 0) return 'vence hoje';
    if (days === 1) return 'vence amanhã';
    return 'vence em ' + days + ' dias';
  }

  // Alertas que a função push deve mandar: 17h = prazo amanhã;
  // 7h = prazo hoje + urgentes atrasadas.
  function pushSelection(demands, today, slot) {
    if (slot === '17h') {
      return demands.filter((d) => isOpen(d) && daysUntil(d.due_date, today) === 1)
        .sort((a, b) => compareDemands(a, b, today));
    }
    return demands.filter((d) => isOpen(d) &&
      (daysUntil(d.due_date, today) === 0 ||
        (d.priority === 'urgent' && alertLevel(d, today) === 'overdue')))
      .sort((a, b) => compareDemands(a, b, today));
  }

  /* ---------------- Modo TV ---------------- */
  // Agrupa as demandas não concluídas para a tela da sala, sem duplicar:
  // urgentes (qualquer prazo) e atrasadas vão para o destaque; o restante
  // cai em hoje / amanhã / próximas (inclui sem prazo). Grupos vazios somem.
  function tvGroups(demands, today) {
    const groups = [
      { key: 'critical', label: 'Urgentes e atrasadas', items: [] },
      { key: 'today', label: 'Hoje', items: [] },
      { key: 'tomorrow', label: 'Amanhã', items: [] },
      { key: 'upcoming', label: 'Próximas', items: [] },
    ];
    demands.filter(isOpen).forEach((d) => {
      const days = daysUntil(d.due_date, today);
      if (d.priority === 'urgent' || (days !== null && days < 0)) groups[0].items.push(d);
      else if (days === 0) groups[1].items.push(d);
      else if (days === 1) groups[2].items.push(d);
      else groups[3].items.push(d);
    });
    groups.forEach((g) => g.items.sort((a, b) => compareDemands(a, b, today)));
    return groups.filter((g) => g.items.length);
  }

  // Fatia os grupos em páginas de até `perPage` demandas, repetindo o
  // cabeçalho do grupo quando ele continua na página seguinte.
  // Retorna [ [ { key, label, items } ], ... ]; sem demandas, uma página vazia.
  function tvPages(demands, today, perPage) {
    const size = Math.max(1, Math.floor(perPage) || 1);
    const flat = [];
    tvGroups(demands, today).forEach((g) =>
      g.items.forEach((d) => flat.push({ key: g.key, label: g.label, demand: d })));
    if (!flat.length) return [[]];
    const pages = [];
    for (let i = 0; i < flat.length; i += size) {
      const page = [];
      flat.slice(i, i + size).forEach((entry) => {
        const last = page[page.length - 1];
        if (last && last.key === entry.key) last.items.push(entry.demand);
        else page.push({ key: entry.key, label: entry.label, items: [entry.demand] });
      });
      pages.push(page);
    }
    return pages;
  }

  return {
    OPEN_STATUSES, isOpen, isMine, addDaysISO,
    parseDate, daysUntil, alertLevel, summarize, alertBand,
    nextDeadline, compareDemands, filterDemands, dueLabel, pushSelection,
    tvGroups, tvPages,
  };
});
