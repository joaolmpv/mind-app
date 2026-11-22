// Testes das funções puras (js/pure.js) — sem DOM, sem Firebase, sem servidor.
// Roda com `node --test tests/` (ou `npm test`), zero dependências externas.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  uid, pad, todayStr, dateOffset, addMinutes,
  createTask, migrateData,
  occursOn, instanceFor, tasksForDate, effectiveTime,
  isCommitment, dayStats, weekStats, weekStatsByPriority, computeStreak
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
    assert.deepEqual(t.completions, {});
    assert.equal(t.anchor_task_id, null);
    assert.equal(t.dificil, false);
    assert.deepEqual(t.subtasks, []);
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

    // Um dia depois tem dow diferente (dias consecutivos nunca têm o mesmo dow) —
    // não deve ocorrer, mesmo sendo depois da data de início.
    const nextDay = new Date(start + 'T00:00:00');
    nextDay.setDate(nextDay.getDate() + 1);
    const nextDayStr = `${nextDay.getFullYear()}-${pad(nextDay.getMonth()+1)}-${pad(nextDay.getDate())}`;
    assert.equal(occursOn(t, nextDayStr), false);

    // Uma semana depois tem o mesmo dow e já é depois da data de início.
    const nextWeek = new Date(start + 'T00:00:00');
    nextWeek.setDate(nextWeek.getDate() + 7);
    const nextWeekStr = `${nextWeek.getFullYear()}-${pad(nextWeek.getMonth()+1)}-${pad(nextWeek.getDate())}`;
    assert.equal(occursOn(t, nextWeekStr), true);
  });
});

describe('recorrência: instanceFor', () => {
  test('ocorrência raiz usa o campo done direto', () => {
    const t = createTask({ date: '2026-01-10', done: true });
    const inst = instanceFor(t, '2026-01-10');
    assert.equal(inst.done, true);
    assert.equal(inst._isRoot, true);
    assert.equal(inst._occurrence, '2026-01-10');
  });

  test('ocorrência não-raiz usa completions, não o done da raiz', () => {
    const t = createTask({ date: '2026-01-10', done: false, frequency: 'daily', completions: { '2026-01-12': true } });
    const withCompletion = instanceFor(t, '2026-01-12');
    assert.equal(withCompletion.done, true);
    assert.equal(withCompletion._isRoot, false);

    const withoutCompletion = instanceFor(t, '2026-01-13');
    assert.equal(withoutCompletion.done, false);
    assert.equal(withoutCompletion._isRoot, false);
  });
});

describe('recorrência: tasksForDate', () => {
  test('filtra e instancia só as tarefas que ocorrem na data', () => {
    const tasks = [
      createTask({ id: 'a', date: '2026-01-10', frequency: 'none' }),
      createTask({ id: 'b', date: '2026-01-05', frequency: 'daily' }),
      createTask({ id: 'c', date: '2026-01-20', frequency: 'none' }),
    ];
    const result = tasksForDate(tasks, '2026-01-10');
    assert.equal(result.length, 2);
    assert.deepEqual(result.map(t=>t.id).sort(), ['a','b']);
  });
});

describe('effectiveTime', () => {
  test('tarefa sem âncora usa o próprio horário', () => {
    const tasks = [];
    assert.equal(effectiveTime(tasks, createTask({ time: '10:00' })), '10:00');
  });

  test('tarefa ancorada usa o horário da âncora + 5 minutos', () => {
    const anchor = createTask({ id: 'anchor1', time: '08:00' });
    const t = createTask({ anchor_task_id: 'anchor1', time: '23:50' });
    assert.equal(effectiveTime([anchor, t], t), '08:05');
  });

  test('âncora inexistente cai pro próprio horário', () => {
    const t = createTask({ anchor_task_id: 'nao-existe', time: '09:00' });
    assert.equal(effectiveTime([], t), '09:00');
  });

  test('âncora sem horário cai pro próprio horário (sem crash)', () => {
    const anchor = createTask({ id: 'anchor1', time: null });
    const t = createTask({ anchor_task_id: 'anchor1', time: '09:00' });
    assert.equal(effectiveTime([anchor, t], t), '09:00');
  });

  test('addMinutes vira a virada da meia-noite', () => {
    assert.equal(addMinutes('23:58', 5), '00:03');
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
      createTask({ date: '2026-01-10', priority: 'alta', done: true }),
      createTask({ date: '2026-01-10', priority: 'media', done: false }),
      createTask({ date: '2026-01-10', priority: 'lembrete', done: true }), // não entra
      createTask({ date: '2026-01-11', priority: 'alta', done: true }),    // outro dia
    ];
    const s = dayStats(tasks, '2026-01-10');
    assert.equal(s.total, 2);
    assert.equal(s.done, 1);
  });

  test('weekStats soma só a janela rolante de hoje + 6 dias anteriores, exclui lembrete', () => {
    const tasks = [
      createTask({ date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ date: dateOffset(3), priority: 'baixa', done: true }),
      createTask({ date: dateOffset(6), priority: 'media', done: false }),
      createTask({ date: dateOffset(7), priority: 'alta', done: true }),      // fora da janela
      createTask({ date: dateOffset(0), priority: 'lembrete', done: true }), // nunca conta
    ];
    const w = weekStats(tasks);
    assert.equal(w.total, 3);
    assert.equal(w.done, 2);
  });

  test('weekStatsByPriority quebra por categoria e não inclui lembrete', () => {
    const tasks = [
      createTask({ date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ date: dateOffset(1), priority: 'alta', done: false }),
      createTask({ date: dateOffset(2), priority: 'baixa', done: true }),
      createTask({ date: dateOffset(0), priority: 'lembrete', done: true }),
    ];
    const stats = weekStatsByPriority(tasks);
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
      createTask({ date: dateOffset(0), priority: 'alta', done: true }),
      createTask({ date: dateOffset(1), priority: 'alta', done: true }),
      createTask({ date: dateOffset(2), priority: 'alta', done: false }), // quebra aqui
    ];
    assert.equal(computeStreak(tasks), 2);
  });

  test('hoje sem nada feito não zera a sequência dos dias anteriores', () => {
    const tasks = [
      createTask({ date: dateOffset(1), priority: 'alta', done: true }),
      createTask({ date: dateOffset(2), priority: 'alta', done: true }),
      createTask({ date: dateOffset(3), priority: 'alta', done: false }),
    ];
    // hoje (offset 0) não tem nenhuma tarefa -> done=0 -> não conta, mas também não quebra
    assert.equal(computeStreak(tasks), 2);
  });

  test('sem nenhuma tarefa feita, streak é zero', () => {
    assert.equal(computeStreak([]), 0);
  });
});

describe('migrateData', () => {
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

  test('preenche frequency/days/completions/anchor_task_id/dificil/subtasks/goal_id ausentes', () => {
    const data = { tasks: [{ id: 't1', date: '2026-01-10', text: 'x', done: false }], goals: { longo: [], medio: [], curto: [] } };
    migrateData(data);
    const t = data.tasks[0];
    assert.equal(t.frequency, 'none');
    assert.deepEqual(t.days, []);
    assert.deepEqual(t.completions, {});
    assert.equal(t.anchor_task_id, null);
    assert.equal(t.dificil, false);
    assert.deepEqual(t.subtasks, []);
    assert.equal(t.goal_id, null);
  });

  test('não sobrescreve campos que a tarefa já tinha', () => {
    const data = {
      tasks: [{ id: 't1', date: '2026-01-10', text: 'x', done: false, frequency: 'daily', dificil: true, subtasks: [{id:'s1',text:'passo',done:false}] }],
      goals: { longo: [], medio: [], curto: [] }
    };
    migrateData(data);
    const t = data.tasks[0];
    assert.equal(t.frequency, 'daily');
    assert.equal(t.dificil, true);
    assert.equal(t.subtasks.length, 1);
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
