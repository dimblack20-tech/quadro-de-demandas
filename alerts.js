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

  /* ---------------- Férias: início e retorno ----------------
     Em demandas de férias, due_date acompanha o INÍCIO (start_date) e
     return_date é o dia em que a pessoa volta ao trabalho. Início e
     retorno são eventos próprios de alerta: quem já saiu de férias não
     fica "atrasado" até o retorno se aproximar. */
  function isVacation(d) { return !!d && d.category === 'ferias'; }
  function vacationStart(d) {
    if (!isVacation(d)) return null;
    // Demanda antiga de férias: o prazo era o início.
    return d.start_date || d.due_date || null;
  }
  function vacationReturn(d) {
    return isVacation(d) ? (d.return_date || null) : null;
  }
  // Eventos datados da demanda: [{ type: 'start'|'return'|'due', date }]
  function demandEvents(d) {
    if (isVacation(d) && (d.start_date || d.return_date)) {
      const events = [];
      const start = vacationStart(d);
      if (start) events.push({ type: 'start', date: start });
      if (d.return_date) events.push({ type: 'return', date: d.return_date });
      return events;
    }
    return d && d.due_date ? [{ type: 'due', date: d.due_date }] : [];
  }
  // Próximo evento de hoje em diante (null se todos já passaram).
  function nextEvent(d, today) {
    const future = demandEvents(d)
      .filter((e) => daysUntil(e.date, today) !== null && daysUntil(e.date, today) >= 0)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return future[0] || null;
  }
  // Data usada para ordenar/agrupar: o próximo evento; se todos passaram,
  // o último (ex.: retorno vencido continua no topo como atrasado).
  function sortDate(d, today) {
    const next = nextEvent(d, today);
    if (next) return next.date;
    const events = demandEvents(d);
    if (!events.length) return null;
    return events.map((e) => e.date).sort().pop();
  }
  function fmtShort(iso) {
    if (!iso) return '';
    const parts = String(iso).slice(0, 10).split('-');
    return parts[2] + '/' + parts[1];
  }
  // "Férias: início 05/01 · Retorno 26/01" (retorno = dia que volta).
  function vacationLabel(d) {
    if (!isVacation(d)) return '';
    const start = d.start_date || null;
    const ret = d.return_date || null;
    if (!start && !ret) return '';
    const parts = [];
    if (start) parts.push('início ' + fmtShort(start));
    if (ret) parts.push('Retorno ' + fmtShort(ret));
    return '🏖️ Férias: ' + parts.join(' · ');
  }

  // 'overdue' | 'today' | 'soon' | 'none'
  // Urgente alerta a partir de 3 dias antes; normal, 1 dia antes.
  // Férias: vale o próximo evento (início ou retorno); retorno já
  // vencido (ou início vencido sem retorno) é atrasado.
  function alertLevel(demand, today) {
    if (!demand || demand.status === 'done') return 'none';
    const next = nextEvent(demand, today);
    if (!next) {
      return demandEvents(demand).length ? 'overdue' : 'none';
    }
    const days = daysUntil(next.date, today);
    if (days === 0) return 'today';
    const window = demand.priority === 'urgent' ? 3 : 1;
    return days <= window ? 'soon' : 'none';
  }

  /* Cor da borda lateral do card, pela proximidade do próximo evento
     (prazo; em férias, início ou retorno — quem já saiu de férias é
     medido pelo retorno, não fica vermelho pelo início passado):
       'red'     vencido (todos os eventos já passaram) ou vence hoje
       'yellow'  vence em até 3 dias (amanhã, em 2 ou em 3 dias)
       'green'   vence acima de 3 dias (4+ dias, falta tempo)
       'neutral' sem prazo/sem evento (cinza: não parecer "tudo certo"
                 só porque não tem data)
       'done'    concluída (verde apagado, nunca vermelho)
     É só leitura visual: não muda alertas, filtros nem contadores. */
  function deadlineColor(demand, today) {
    if (!demand) return 'neutral';
    if (demand.status === 'done') return 'done';
    if (!demandEvents(demand).length) return 'neutral';
    const next = nextEvent(demand, today);
    if (!next) return 'red';
    const days = daysUntil(next.date, today);
    if (days <= 0) return 'red';
    return days <= 3 ? 'yellow' : 'green';
  }

  const OPEN_STATUSES = ['open', 'in_progress', 'waiting'];

  function isOpen(d) { return !!d && OPEN_STATUSES.includes(d.status || 'open'); }

  function normalizeIdentity(value) {
    return String(value || '').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  // "Minhas demandas": as que EU cadastrei (created_by_email é quem estava
  // logado ao criar). O campo `assignee` guarda o SOLICITANTE (texto livre,
  // ex.: quem pediu a demanda) e não define o filtro.
  function isMine(demand, identity) {
    if (!isOpen(demand) || !identity) return false;
    const email = normalizeIdentity(identity.email);
    return !!email && normalizeIdentity(demand.created_by_email) === email;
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
      dueToday: open.filter((d) =>
        demandEvents(d).some((e) => daysUntil(e.date, today) === 0)).length,
      done: demands.length - open.length,
    };
  }

  // Demandas da faixa "Não esquecer": atrasadas, de hoje e em janela de alerta.
  function alertBand(demands, today) {
    return demands
      .filter((d) => isOpen(d) && alertLevel(d, today) !== 'none')
      .sort((a, b) => compareDemands(a, b, today));
  }

  // Próximo evento (prazo, início ou retorno de férias) de hoje em diante.
  function nextDeadlineInfo(demands, today) {
    const candidates = demands.filter(isOpen)
      .map((d) => ({ demand: d, event: nextEvent(d, today) }))
      .filter((c) => c.event)
      .sort((a, b) => String(a.event.date).localeCompare(String(b.event.date)) ||
        compareDemands(a.demand, b.demand, today));
    return candidates[0] || null;
  }
  function nextDeadline(demands, today) {
    const info = nextDeadlineInfo(demands, today);
    return info ? info.demand : null;
  }

  const LEVEL_ORDER = { overdue: 0, today: 1, soon: 2, none: 3 };

  function compareDemands(a, b, today) {
    const la = LEVEL_ORDER[alertLevel(a, today)];
    const lb = LEVEL_ORDER[alertLevel(b, today)];
    if (la !== lb) return la - lb;
    const pa = a.priority === 'urgent' ? 0 : 1;
    const pb = b.priority === 'urgent' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const da = sortDate(a, today) || '9999-12-31';
    const db = sortDate(b, today) || '9999-12-31';
    if (da !== db) return String(da).localeCompare(String(db));
    return String(a.title || '').localeCompare(String(b.title || ''), 'pt-BR');
  }

  // filter: abertas | minhas | urgentes | atrasadas | hoje | proximos7 | concluidas
  // identity (opcional): { email, name } da pessoa logada, para "minhas".
  // category (opcional): 'todos' (ou vazio) mostra tudo junto; um valor de
  // categoria (ferias, material…) combina com a aba e com a busca.
  function filterDemands(demands, filter, today, search, identity, category) {
    const q = String(search || '').trim().toLowerCase();
    let list = demands.slice();
    if (category && category !== 'todos') {
      list = list.filter((d) => d.category === category);
    }
    if (filter === 'concluidas') list = list.filter((d) => d.status === 'done');
    else list = list.filter(isOpen);
    if (filter === 'minhas') list = list.filter((d) => isMine(d, identity));
    if (filter === 'urgentes') list = list.filter((d) => d.priority === 'urgent');
    if (filter === 'atrasadas') list = list.filter((d) => alertLevel(d, today) === 'overdue');
    if (filter === 'hoje') {
      list = list.filter((d) =>
        demandEvents(d).some((e) => daysUntil(e.date, today) === 0));
    }
    if (filter === 'proximos7') {
      // Sem repetir as outras abas: hoje fica em "Hoje" e vencida fica em
      // "Atrasadas". Aqui entra só o próximo evento (prazo; em férias,
      // início ou retorno) de amanhã até daqui a 7 dias, inclusive.
      list = list.filter((d) => {
        const next = nextEvent(d, today);
        if (!next) return false;
        const days = daysUntil(next.date, today);
        return days !== null && days >= 1 && days <= 7;
      });
    }
    if (q) {
      list = list.filter((d) =>
        // assignee = solicitante (texto livre); busca também por quem criou
        // e pelas datas de férias (início/retorno em dd/mm e aaaa-mm-dd).
        [d.title, d.assignee, d.created_by_name, d.created_by_email, d.notes,
          d.category, vacationLabel(d),
          d.start_date, d.return_date,
          d.start_date ? fmtShort(d.start_date) : null,
          d.return_date ? fmtShort(d.return_date) : null]
          .filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    return list.sort((a, b) => compareDemands(a, b, today));
  }

  function dueLabel(demand, today) {
    if (demand.status === 'done') return 'concluída';
    if (isVacation(demand) && (demand.start_date || demand.return_date)) {
      const startDays = daysUntil(vacationStart(demand), today);
      const returnDays = daysUntil(demand.return_date, today);
      if (returnDays !== null && returnDays < 0) {
        return returnDays === -1 ? 'retorno foi ontem'
          : 'retorno há ' + Math.abs(returnDays) + ' dias';
      }
      if (returnDays === 0) return 'retorno hoje';
      if (returnDays === 1 && (startDays === null || startDays < 0)) return 'retorno amanhã';
      if (startDays === 0) return 'férias começam hoje';
      if (startDays === 1) return 'férias começam amanhã';
      if (startDays !== null && startDays > 1) return 'férias em ' + startDays + ' dias';
      if (startDays !== null && startDays < 0 && returnDays !== null) {
        return 'em férias · retorno em ' + returnDays + ' dias';
      }
      if (startDays !== null && startDays < 0) {
        return startDays === -1 ? 'férias começaram ontem'
          : 'férias começaram há ' + Math.abs(startDays) + ' dias';
      }
      if (returnDays !== null) return 'retorno em ' + returnDays + ' dias';
      return 'sem prazo';
    }
    const days = daysUntil(demand.due_date, today);
    if (days === null) return 'sem prazo';
    if (days < -1) return 'atrasada há ' + Math.abs(days) + ' dias';
    if (days === -1) return 'atrasada desde ontem';
    if (days === 0) return 'vence hoje';
    if (days === 1) return 'vence amanhã';
    return 'vence em ' + days + ' dias';
  }

  // Texto da faixa "Não esquecer": deixa claro se é início ou retorno.
  function alertBandLabel(demand, today) {
    if (isVacation(demand) && (demand.start_date || demand.return_date)) {
      const startDays = daysUntil(vacationStart(demand), today);
      const returnDays = daysUntil(demand.return_date, today);
      if (returnDays === 0) return '↩️ retorno de férias hoje';
      if (returnDays === 1 && (startDays === null || startDays < 0)) {
        return '↩️ retorno de férias amanhã';
      }
      if (startDays === 0) return '🏖️ início das férias hoje';
      if (startDays === 1) return '🏖️ início das férias amanhã';
    }
    return dueLabel(demand, today);
  }

  // Alertas que a função push deve mandar: 17h = evento amanhã (prazo,
  // início ou retorno de férias); 7h = evento hoje + urgentes atrasadas.
  function pushSelection(demands, today, slot) {
    const target = slot === '17h' ? 1 : 0;
    return demands.filter((d) => isOpen(d) &&
      (demandEvents(d).some((e) => daysUntil(e.date, today) === target) ||
        (slot !== '17h' && d.priority === 'urgent' &&
          alertLevel(d, today) === 'overdue')))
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
      // Agrupa pelo próximo evento: férias em andamento caem no retorno,
      // não ficam presas em "atrasadas" pelo início já passado.
      const next = nextEvent(d, today);
      const days = next ? daysUntil(next.date, today) : null;
      if (d.priority === 'urgent' || alertLevel(d, today) === 'overdue') groups[0].items.push(d);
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
    isVacation, vacationStart, vacationReturn, demandEvents, nextEvent,
    vacationLabel, alertBandLabel,
    parseDate, daysUntil, alertLevel, deadlineColor, summarize, alertBand,
    nextDeadline, nextDeadlineInfo, compareDemands, filterDemands,
    dueLabel, pushSelection,
    tvGroups, tvPages,
  };
});
