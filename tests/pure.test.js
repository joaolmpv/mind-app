// Testes das funções puras (js/pure.js) — sem DOM, sem Firebase, sem servidor.
// Roda com `node --test` (ou `npm test`), zero dependências externas.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  uid, pad, todayStr, dateOffset, addMinutes, completionKey,
  createTask, migrateData, migrateTasksV1toV2, flattenLegacyGoals,
  buildTasksByGoal, buildAnchoredBy,
  occursOn, instanceFor, tasksForDate, effectiveTime,
  isCommitment, dayStats, weekStats, weekStatsByPriority, computeStreak,
  nextStepFor, needsBoost
} from '../js/pure.js';

describe('createTask', () => {
  test('preenche todos os defaults quando partial é vazio', () => {
    const t = createTask({});
    assert.equal(typeof t.id, 'string');
    assert.ok(t.id.length > 0);
    assert.equal(t.date, null);
    assert.equal(t.time, null);
    assert.equal(t.priority, null);
    assert.equal(t.text, '');
    assert.equal(t.done, false);
    assert.equal(t.goal_id, null);
    assert.equal(t.frequency, 'none');
    assert.deepEqual(t.days, []);
    assert.equal(t.anchor_task_id, null);
    assert.equal(t.dificil, false);
    assert.deepEqual(t.subtasks, []);
    assert.equal('completions' in t, false, 'completions não é mais campo da tarefa (schemaVersion 2)');
  });

  test('partial sobrescreve só os campos informados, preserva o resto', () => {
    const t = createTask({ date: '2026-01-10', text: 'Fazer algo', priority: 'alta' });
    assert.equal(t.date, '2026-01-10');
    assert.equal(t.text, 'Fazer algo');
    assert.equal(t.priority, 'alta');
    assert.equal(t.frequency, 'none'); // default preservado
    assert.deepEqual(t.subtasks, []);  // default preservado
  });

  test('um id passado em partial é preservado (reaproveitar objeto existente)', () => {
    const t = createTask({ id: 'abc123', date: '2026-01-10' });
    assert.equal(t.id, 'abc123');
  });
});

describe('uid', () => {
  test('gera ids diferentes em chamadas sucessivas', () => {
    const ids = new Set(Array.from({ length: 20 }, () => uid()));
    assert.equal(ids.size, 20);
  });
});

describe('índices: buildTasksByGoal / buildAnchoredBy', () => {
  test('buildTasksByGoal agrupa tarefas por goal_id, ignora as sem meta', () => {
    const tasks = [
      createTask({ id: 't1', goal_id: 'g1' }),
      createTask({ id: 't2', goal_id: 'g1' }),
      createTask({ id: 't3', goal_id: 'g2' }),
      createTask({ id: 't4', goal_id: null }),
    ];
    const map = buildTasksByGoal(tasks);
    assert.equal(map.get('g1').length, 2);
    assert.equal(map.get('g2').length, 1);
    assert.equal(map.has(null), false);
  });

  test('buildAnchoredBy agrupa tarefas por anchor_task_id', () => {
    const tasks = [
      createTask({ id: 't1' }),
      createTask({ id: 't2', anchor_task_id: 't1' }),
      createTask({ id: 't3', anchor_task_id: 't1' }),
    ];
    const map = buildAnchoredBy(tasks);
    assert.equal(map.get('t1').length, 2);
  });
});

describe('recorrência: occursOn', () => {
  test('tarefa sem data nunca ocorre', () => {
    assert.equal(occursOn(createTask({ date: null }), todayStr()), false);
  });

  test('frequency none só ocorre na própria data', () => {
    const t = createTask({ date: '2026-01-10', frequency: 'none' });
    assert.equal(occursOn(t, '2026-01-10'), true);
    assert.equal(occursOn(t, '2026-01-11'), false);
    assert.equal(occursOn(t, '2026-01-09'), false);
  });

  test('frequency daily ocorre todo dia a partir da data, nunca antes', () => {
    const t = createTask({ date: '2026-01-10', frequency: 'daily' });
    assert.equal(occursOn(t, '2026-01-09'), false);
    assert.equal(occursOn(t, '2026-01-10'), true);
    assert.equal(occursOn(t, '2026-03-01'), true);
  });

  test('frequency weekly só ocorre nos dias da semana marcados, a partir da data', () => {
    const start = '2026-01-10';
    const startDow = new Date(start + 'T00:00:00').getDay();
    const t = createTask({ date: start, frequency: 'weekly', days: [startDow] });
    assert.equal(occursOn(t, start), true, 'ocorre no próprio dia (mesmo dow)');

    const nextDay = new Date(start + 'T00:00:00');
    nextDay.setDate(nextDay.getDate() + 1);
    const nextDayStr = `${nextDay.getFullYear()}-${pad(nextDay.getMonth()+1)}-${pad(nextDay.getDate())}`;
    assert.equal(occursOn(t, nextDayStr), false);

    const nextWeek = new Date(start + 'T00:00:00');
    nextWeek.setDate(nextWeek.getDate() + 7);
    const nextWeekStr = `${nextWeek.getFullYear()}-${pad(nextWeek.getMonth()+1)}-${pad(nextWeek.getDate())}`;
    assert.equal(occursOn(t, nextWeekStr), true);
  });
});

describe('recorrência: instanceFor (unificado — toda ocorrência vem de completionsSet)', () => {
  test('tarefa não-recorrente usa o campo done direto, ignora completionsSet', () => {
    const t = createTask({ date: '2026-01-10', frequency: 'none', done: true });
    const inst = instanceFor(t, '2026-01-10', new Set());
    assert.equal(inst.done, true);
    assert.equal(inst._isRoot, true);
    assert.equal(inst._occurrence, '2026-01-10');
  });

  test('tarefa recorrente: a ocorrência raiz TAMBÉM vem de completionsSet, não de t.done', () => {
    const t = createTask({ date: '2026-01-10', frequency: 'daily', done: true }); // done é ignorado
    const semCompletion = instanceFor(t, '2026-01-10', new Set());
    assert.equal(semCompletion.done, false, 'done:true na tarefa não vale mais pra recorrente');

    const comCompletion = instanceFor(t, '2026-01-10', new Set([completionKey(t.id, '2026-01-10')]));
    assert.equal(comCompletion.done, true);
  });

  test('tarefa recorrente: ocorrência não-raiz também vem de completionsSet', () => {
    const t = createTask({ id: 'r1', date: '2026-01-10', frequency: 'daily', done: false });
    const set = new Set([completionKey('r1', '2026-01-12')]);
    assert.equal(instanceFor(t, '2026-01-12', set).done, true);
    assert.equal(instanceFor(t, '2026-01-13', set).done, false);
  });
});

describe('recorrência: tasksForDate', () => {
  test('filtra e instancia só as tarefas que ocorrem na data', () => {
    const tasks = [
      createTask({ id: 'a', date: '2026-01-10', frequency: 'none' }),
      createTask({ id: 'b', date: '2026-01-05', frequency: 'daily' }),
      createTask({ id: 'c', date: '2026-01-20', frequency: 'none' }),
    ];
    const result = tasksForDate(tasks, '2026-01-10', new Set());
    assert.equal(result.length, 2);
    assert.deepEqual(result.map(t=>t.id).sort(), ['a','b']);
  });
});

describe('effectiveTime', () => {
  test('tarefa sem âncora usa o próprio horário', () => {
    assert.equal(effectiveTime(new Map(), createTask({ time: '10:00' })), '10:00');
  });

  test('tarefa ancorada usa o horário da âncora + 5 minutos', () => {
    const anchor = createTask({ id: 'anchor1', time: '08:00' });
    const t = createTask({ anchor_task_id: 'anchor1', time: '23:50' });
    const tasksById = new Map([[anchor.id, anchor], [t.id, t]]);
    assert.equal(effectiveTime(tasksById, t), '08:05');
  });

  test('âncora inexistente cai pro próprio horário', () => {
    const t = createTask({ anchor_task_id: 'nao-existe', time: '09:00' });
    assert.equal(effectiveTime(new Map(), t), '09:00');
  });

  test('âncora sem horário cai pro próprio horário (sem crash)', () => {
    const anchor = createTask({ id: 'anchor1', time: null });
    const t = createTask({ anchor_task_id: 'anchor1', time: '09:00' });
    const tasksById = new Map([[anchor.id, anchor], [t.id, t]]);
    assert.equal(effectiveTime(tasksById, t), '09:00');
  });

  test('addMinutes vira a virada da meia-noite', () => {
    assert.equal(addMinutes('23:58', 5), '00:03');
  });
});

describe('metas: nextStepFor / needsBoost (via índice tasksByGoal)', () => {
  test('nextStepFor acha a tarefa futura/hoje mais próxima da meta, ignora concluídas', () => {
    const tasks = [
      createTask({ id: 't1', goal_id: 'g1', date: dateOffset(-5), time: '10:00', done: false }),
      createTask({ id: 't2', goal_id: 'g1', date: dateOffset(-2), time: '08:00', done: false }),
      createTask({ id: 't3', goal_id: 'g1', date: dateOffset(-2), time: '07:00', done: true }),
      createTask({ id: 'other', goal_id: 'g2', date: dateOffset(-1) }),
    ];
    const byGoal = buildTasksByGoal(tasks);
    const next = nextStepFor(byGoal, 'g1');
    assert.equal(next.id, 't2');
  });

  test('needsBoost é true só quando não há próximo passo e a meta é antiga (>7 dias)', () => {
    const byGoal = buildTasksByGoal([]);
    const metaAntiga = { id: 'g1', created: Date.now() - 8*24*60*60*1000 };
    const metaRecente = { id: 'g2', created: Date.now() };
    assert.equal(needsBoost(byGoal, metaAntiga), true);
    assert.equal(needsBoost(byGoal, metaRecente), false);
  });
});

describe('constância: isCommitment', () => {
  test('alta/media/baixa contam como compromisso, lembrete e nulo não', () => {
    assert.equal(isCommitment({ priority: 'alta' }), true);
    assert.equal(isCommitment({ priority: 'media' }), true);
    assert.equal(isCommitment({ priority: 'baixa' }), true);
    assert.equal(isCommitment({ priority: 'lembrete' }), false);
    assert.equal(isCommitment({ priority: null }), false);
  });
});

describe('constância: dayStats / weekStats / weekStatsByPriority', () => {
  test('dayStats conta só tarefas-compromisso do dia, feitas e totais', () => {
    const tasks = [
      createTask({ id:'a', date: '2026-01-10', priority: 'alta', done: true }),
      createTask({ id:'b', date: '2026-01-10', priority: 'media', done: false }),
      createTask({ id:'c', date: '2026-01-10', priority: 'lembrete', done: true }), // não entra
      createTask({ id:'d', date: '2026-01-11', priority: 'alta', done: true }),    // outro dia
    ];
    const s = dayStats(tasks, '2026-01-10', new Set());
    assert.equal(s.total, 2);
    assert.equal(s.done, 1);
  });

  test('dayStats conta tarefa recorrente feita via completionsSet, não via done', () => {
    const t = createTask({ id: 'r1', date: '2026-01-05', frequency: 'daily', priority: 'alta', done: true });
    const semCompletion = dayStats([t], '2026-01-10', new Set());
    assert.equal(semCompletion.done, 0, 'done:true na tarefa não conta pra recorrente');

    const comCompletion = dayStats([t], '2026-01-10', new Set([completionKey('r1','2026-01-10')]));
    assert.equal(comCompletion.done, 1);
  });

  test('weekStats soma só a janela rolante de hoje + 6 dias anteriores, exclui lembrete', () => {
    const tasks = [
      createTask({ id:'a', date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ id:'b', date: dateOffset(3), priority: 'baixa', done: true }),
      createTask({ id:'c', date: dateOffset(6), priority: 'media', done: false }),
      createTask({ id:'d', date: dateOffset(7), priority: 'alta', done: true }),      // fora da janela
      createTask({ id:'e', date: dateOffset(0), priority: 'lembrete', done: true }), // nunca conta
    ];
    const w = weekStats(tasks, new Set());
    assert.equal(w.total, 3);
    assert.equal(w.done, 2);
  });

  test('weekStatsByPriority quebra por categoria e não inclui lembrete', () => {
    const tasks = [
      createTask({ id:'a', date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ id:'b', date: dateOffset(1), priority: 'alta', done: false }),
      createTask({ id:'c', date: dateOffset(2), priority: 'baixa', done: true }),
      createTask({ id:'d', date: dateOffset(0), priority: 'lembrete', done: true }),
    ];
    const stats = weekStatsByPriority(tasks, new Set());
    assert.equal(stats.alta.total, 2);
    assert.equal(stats.alta.done, 1);
    assert.equal(stats.baixa.total, 1);
    assert.equal(stats.baixa.done, 1);
    assert.equal(stats.media.total, 0);
    assert.equal(stats.lembrete, undefined);
  });
});

describe('constância: computeStreak', () => {
  test('conta dias consecutivos com pelo menos 1 compromisso feito', () => {
    const tasks = [
      createTask({ id:'a', date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ id:'b', date: dateOffset(1), priority: 'alta', done: true }),
      createTask({ id:'c', date: dateOffset(2), priority: 'alta', done: false }), // quebra aqui
    ];
    assert.equal(computeStreak(tasks, new Set()), 2);
  });

  test('hoje sem nada feito não zera a sequência dos dias anteriores', () => {
    const tasks = [
      createTask({ id:'a', date: dateOffset(1), priority: 'alta', done: true }),
      createTask({ id:'b', date: dateOffset(2), priority: 'alta', done: true }),
      createTask({ id:'c', date: dateOffset(3), priority: 'alta', done: false }),
    ];
    assert.equal(computeStreak(tasks, new Set()), 2);
  });

  test('sem nenhuma tarefa feita, streak é zero', () => {
    assert.equal(computeStreak([], new Set()), 0);
  });
});

describe('migrateData (shape legado, schemaVersion 1)', () => {
  test('tarefa sem o campo date (legado) ganha a data de hoje', () => {
    const data = { tasks: [{ id: 'old1', text: 'Tarefa antiga', done: false }], goals: { longo: [], medio: [], curto: [] } };
    migrateData(data);
    assert.equal(data.tasks[0].date, todayStr());
  });

  test('tarefa com date explicitamente null (não classificada) não é alterada', () => {
    const data = { tasks: [{ id: 'nc1', date: null, text: 'Captura rápida', done: false }], goals: { longo: [], medio: [], curto: [] } };
    migrateData(data);
    assert.equal(data.tasks[0].date, null);
  });

  test('meta sem created ganha created=0; meta com created é preservada', () => {
    const data = {
      tasks: [],
      goals: { longo: [{ id: 'g1', text: 'Meta antiga', done: false }], medio: [], curto: [{ id: 'g2', text: 'Meta nova', done: false, created: 123 }] }
    };
    migrateData(data);
    assert.equal(data.goals.longo[0].created, 0);
    assert.equal(data.goals.curto[0].created, 123);
  });

  test('data.links ausente se torna lista vazia; se já existir, é preservada', () => {
    const semLinks = { tasks: [], goals: { longo: [], medio: [], curto: [] } };
    migrateData(semLinks);
    assert.deepEqual(semLinks.links, []);

    const comLinks = { tasks: [], goals: { longo: [], medio: [], curto: [] }, links: [{ id: 'l1' }] };
    migrateData(comLinks);
    assert.equal(comLinks.links.length, 1);
  });
});

describe('migrateTasksV1toV2 (separa completions da tarefa)', () => {
  test('tarefa não-recorrente mantém done na própria tarefa, não gera completion', () => {
    const { tasks, completions } = migrateTasksV1toV2([
      createTask({ id: 't1', frequency: 'none', done: true }),
    ]);
    assert.equal(tasks[0].done, true);
    assert.equal('completions' in tasks[0], false);
    assert.equal(completions.length, 0);
  });

  test('tarefa recorrente com done=true na raiz gera completion da data raiz', () => {
    const t = createTask({ id: 'r1', date: '2026-01-10', frequency: 'daily', done: true });
    const { tasks, completions } = migrateTasksV1toV2([t]);
    assert.equal('done' in tasks[0], false, 'done deixa de ser campo da tarefa recorrente');
    assert.deepEqual(completions, [{ taskId: 'r1', date: '2026-01-10' }]);
  });

  test('tarefa recorrente com done=false na raiz e completions antigas gera só as completions marcadas', () => {
    const t = createTask({ id: 'r1', date: '2026-01-10', frequency: 'daily', done: false });
    t.completions = { '2026-01-11': true, '2026-01-12': false };
    const { completions } = migrateTasksV1toV2([t]);
    assert.deepEqual(completions, [{ taskId: 'r1', date: '2026-01-11' }]);
  });

  test('tarefa recorrente com done=true na raiz E completions antigas: gera as duas', () => {
    const t = createTask({ id: 'r1', date: '2026-01-10', frequency: 'daily', done: true });
    t.completions = { '2026-01-11': true };
    const { completions } = migrateTasksV1toV2([t]);
    const dates = completions.map(c=>c.date).sort();
    assert.deepEqual(dates, ['2026-01-10', '2026-01-11']);
  });
});

describe('flattenLegacyGoals (users/{uid}/goals ganha o campo horizon)', () => {
  test('achata as 3 colunas numa lista única, cada meta com horizon', () => {
    const goals = {
      longo: [{ id: 'g1', text: 'Meta longa', done: false }],
      medio: [],
      curto: [{ id: 'g2', text: 'Meta curta', done: true, created: 42 }]
    };
    const flat = flattenLegacyGoals(goals);
    assert.equal(flat.length, 2);
    const g1 = flat.find(g=>g.id==='g1');
    assert.equal(g1.horizon, 'longo');
    assert.equal(g1.created, 0, 'created ausente vira 0, igual migrateData');
    const g2 = flat.find(g=>g.id==='g2');
    assert.equal(g2.horizon, 'curto');
    assert.equal(g2.created, 42);
  });

  test('goals vazio ou ausente não quebra, devolve lista vazia', () => {
    assert.deepEqual(flattenLegacyGoals({ longo: [], medio: [], curto: [] }), []);
    assert.deepEqual(flattenLegacyGoals(undefined), []);
  });
});
