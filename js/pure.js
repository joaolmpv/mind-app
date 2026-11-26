// Funções puras: sem DOM, sem Firebase, sem estado global escondido. Tudo que essas
// funções precisam vem por parâmetro (tasks, completionsSet, etc.) e o resultado depende
// só desses parâmetros — por isso são as únicas deste app testadas com `node --test`
// (ver tests/).

export function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

export function pad(n){ return String(n).padStart(2,'0'); }

export function todayStr(){ const d=new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; }

export function formatDateShort(dateStr){
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' });
}

export function dateOffset(n){
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}

export function addMinutes(timeStr, minutes){
  const [h,m] = timeStr.split(':').map(Number);
  const total = ((h*60+m+minutes) % 1440 + 1440) % 1440;
  return `${pad(Math.floor(total/60))}:${pad(total%60)}`;
}

// Chave do documento users/{uid}/completions/{taskId_data} — a mesma convenção é usada
// pra montar o Set em memória (store.js) e pra escrever/apagar o documento (firebase.js).
export function completionKey(taskId, dateStr){ return `${taskId}_${dateStr}`; }

// ---- Fábrica de Tarefa ----
// Todo campo tem um default aqui, então nenhum ponto de criação (addTask, captura rápida,
// classificação, migração, importação) precisa repetir essa lista. `partial` pode trazer
// qualquer subconjunto de campos (inclusive `id`, pra reaproveitar num objeto já
// existente) — o que não vier em `partial` cai no default.
// Desde o schemaVersion 2 não existe mais campo `completions` na tarefa: toda conclusão
// (de tarefa recorrente ou não) é um documento em users/{uid}/completions — ver
// instanceFor().
export function createTask(partial){
  return Object.assign({
    id: uid(),
    date: null,
    time: null,
    priority: null,
    text: '',
    done: false,
    goal_id: null,
    frequency: 'none',
    days: [],
    anchor_task_id: null,
    dificil: false,
    subtasks: []
  }, partial || {});
}

// Preenche campos novos (goal_id, created) em dados no formato antigo (schemaVersion 1:
// tasks/goals/links em arrays dentro de um único documento) — usado hoje só pela migração
// (pra normalizar o shape antes de separar em completions, ver migrateTasksV1toV2) e pela
// importação de um backup antigo. Muta `data` (e os objetos dentro dele) em vez de
// devolver uma cópia.
// Importante: usa "=== undefined" (não "!t.date") para não confundir tarefa antiga (sem
// campo) com tarefa intencionalmente não classificada (date explicitamente null).
export function migrateData(data){
  data.tasks.forEach(t=>{
    if(t.date === undefined) t.date = todayStr();
    Object.assign(t, createTask(t));
  });
  ['longo','medio','curto'].forEach(key=>{
    (data.goals[key] || []).forEach(g=>{
      if(g.created === undefined) g.created = 0;
    });
  });
  if(data.links === undefined) data.links = [];
  return data;
}

// ---- Migração schemaVersion 1 -> 2 ----
// No modelo antigo, cada tarefa recorrente guardava um mapa `completions` embutido
// (`{ 'AAAA-MM-DD': true }`) e usava o campo `done` só pra data raiz (t.date). No modelo
// novo, toda ocorrência de uma tarefa recorrente — inclusive a raiz — é um documento
// separado em users/{uid}/completions, e o campo `done` da própria tarefa deixa de valer
// pra recorrentes (só continua valendo pra tarefas não-recorrentes).
// Esta função é pura: recebe as tarefas no formato antigo (já com migrateData aplicado) e
// devolve { tasks, completions } no formato novo — tasks sem o campo `completions`, e um
// array de { taskId, date } com uma entrada pra cada ocorrência que estava concluída
// (inclusive a raiz, se t.done era true numa recorrente). Quem grava isso no Firestore é
// migration.js — esta função não faz nenhum I/O.
export function migrateTasksV1toV2(tasks){
  const completions = [];
  const newTasks = tasks.map(t=>{
    const isRecurring = t.frequency && t.frequency !== 'none';
    const { completions: oldCompletions, done, ...rest } = t;
    if(isRecurring){
      if(done && t.date) completions.push({ taskId: t.id, date: t.date });
      Object.keys(oldCompletions || {}).forEach(dateStr=>{
        if(oldCompletions[dateStr]) completions.push({ taskId: t.id, date: dateStr });
      });
      return rest; // done fica de fora: pra recorrente, done não é mais um campo da tarefa
    }
    return { ...rest, done: !!done }; // não-recorrente: done continua sendo campo da tarefa
  });
  return { tasks: newTasks, completions };
}

// Achata o shape legado de metas ({longo:[],medio:[],curto:[]}) numa lista única, cada
// meta com o campo `horizon` — é o shape que users/{uid}/goals usa desde o schemaVersion
// 2. Usado pela migração automática (migration.js) e pela importação de um backup
// schemaVersion 1 (ui.js).
export function flattenLegacyGoals(goals){
  const out = [];
  ['longo','medio','curto'].forEach(horizon=>{
    (goals && goals[horizon] || []).forEach(g=>{
      out.push({ id: g.id, horizon, text: g.text, done: !!g.done, created: g.created || 0 });
    });
  });
  return out;
}

// ---- Índices em memória ----
// Usados no lugar de `.find()` em array a cada render — construídos de novo (baratos: são
// só Maps a partir de um array) a cada snapshot de tasks, não em cada chamada de render.
export function buildTasksByGoal(tasks){
  const map = new Map();
  tasks.forEach(t=>{
    if(!t.goal_id) return;
    if(!map.has(t.goal_id)) map.set(t.goal_id, []);
    map.get(t.goal_id).push(t);
  });
  return map;
}

export function buildAnchoredBy(tasks){
  const map = new Map();
  tasks.forEach(t=>{
    if(!t.anchor_task_id) return;
    if(!map.has(t.anchor_task_id)) map.set(t.anchor_task_id, []);
    map.get(t.anchor_task_id).push(t);
  });
  return map;
}

// ---- Recorrência ----
// Uma tarefa com frequency !== 'none' é um "modelo": a lista de tasks guarda só ela (nunca
// duplica), e as ocorrências em outros dias são geradas na hora (renderização), nunca
// salvas. `completionsSet` é o Set de completionKey(taskId,date) carregados em memória
// (janela de 120 dias + futuro, ou a consulta pontual de um mês antigo no Calendário).
export function occursOn(t, dateStr){
  if(!t.date || dateStr < t.date) return false;
  if(!t.frequency || t.frequency === 'none') return t.date === dateStr;
  if(t.frequency === 'daily') return true;
  if(t.frequency === 'weekly'){
    const dow = new Date(dateStr + 'T00:00:00').getDay();
    return (t.days || []).includes(dow);
  }
  return false;
}

// Instância "renderizável" de uma tarefa para uma data específica. Tarefa recorrente: o
// `done` da ocorrência (qualquer uma, inclusive a raiz) vem só de completionsSet — o
// campo `done` da tarefa em si é ignorado. Tarefa não-recorrente: `done` é o campo da
// própria tarefa (só existe uma ocorrência possível, a raiz).
export function instanceFor(t, dateStr, completionsSet){
  const isRecurring = !!(t.frequency && t.frequency !== 'none');
  const done = isRecurring
    ? !!(completionsSet && completionsSet.has(completionKey(t.id, dateStr)))
    : !!t.done;
  return Object.assign({}, t, { done, _occurrence: dateStr, _isRoot: dateStr === t.date });
}

export function tasksForDate(tasks, dateStr, completionsSet){
  return tasks.filter(t => occursOn(t, dateStr)).map(t => instanceFor(t, dateStr, completionsSet));
}

// Horário efetivo pra ordenar na timeline: se ancorada, horário da âncora + 5min (só um
// nível — a âncora da âncora, se existir, é ignorada, pra não ter encadeamento/ciclo).
// `tasksById` é o índice Map(id -> tarefa) — troca o .find() em array por lookup O(1).
export function effectiveTime(tasksById, t){
  if(t.anchor_task_id){
    const anchor = tasksById.get(t.anchor_task_id);
    if(anchor && anchor.time) return addMinutes(anchor.time, 5);
  }
  return t.time;
}

// ---- Metas ----
const SEVEN_DAYS_MS = 7*24*60*60*1000;

// Próxima tarefa futura (ou de hoje), não concluída, vinculada a essa meta. `tasksByGoal`
// é o índice de buildTasksByGoal(tasks) — troca um .filter() no array inteiro por uma
// busca direta pelas tarefas da meta.
export function nextStepFor(tasksByGoal, goalId){
  const candidates = (tasksByGoal.get(goalId) || []).filter(t => !t.done && t.date && t.date >= todayStr());
  if(candidates.length === 0) return null;
  candidates.sort((a,b)=> a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date));
  return candidates[0];
}

// Meta sem próximo passo há mais de 7 dias desde a criação: sobe para o topo da coluna (só na exibição).
export function needsBoost(tasksByGoal, g){
  return !nextStepFor(tasksByGoal, g.id) && (Date.now() - g.created > SEVEN_DAYS_MS);
}

// ---- Janela de "semana" da constância e da Revisão ----
// Aqui "semana" é uma janela ROLANTE: hoje + os 6 dias anteriores (dateOffset(0..6)),
// recalculada a qualquer momento — não é a semana de calendário (domingo-sábado) que a
// aba Calendário usa pra desenhar a grade do mês. São dois conceitos diferentes que só
// coincidem por coincidência em alguns dias — por isso a UI chama este cálculo de
// "últimos 7 dias", nunca "esta semana".

// "Compromisso de disciplina" = prioridade alta/media/baixa. Lembrete fica de fora do
// cálculo (não é algo que se "cumpre", é só um aviso).
export function isCommitment(t){ return t.priority === 'alta' || t.priority === 'media' || t.priority === 'baixa'; }

export function dayStats(tasks, dateStr, completionsSet){
  const dayTasks = tasksForDate(tasks, dateStr, completionsSet).filter(isCommitment);
  return { date: dateStr, done: dayTasks.filter(t=>t.done).length, total: dayTasks.length };
}

export function weekStats(tasks, completionsSet){
  let done = 0, total = 0;
  for(let i=0;i<7;i++){
    const s = dayStats(tasks, dateOffset(i), completionsSet);
    done += s.done; total += s.total;
  }
  return { done, total };
}

// Mesmo cálculo de constância dos últimos 7 dias, quebrado por categoria — usado na aba Revisão.
export function weekStatsByPriority(tasks, completionsSet){
  const cats = { alta:{done:0,total:0}, media:{done:0,total:0}, baixa:{done:0,total:0} };
  for(let i=0;i<7;i++){
    tasksForDate(tasks, dateOffset(i), completionsSet).forEach(t=>{
      if(cats[t.priority]){
        cats[t.priority].total++;
        if(t.done) cats[t.priority].done++;
      }
    });
  }
  return cats;
}

// Dias seguidos com pelo menos 1 tarefa concluída, contando hoje para trás. Se hoje ainda
// não tem nenhuma concluída, hoje simplesmente não entra na contagem (o dia não acabou) —
// mas isso não zera a sequência dos dias anteriores.
export function computeStreak(tasks, completionsSet){
  const startOffset = dayStats(tasks, todayStr(), completionsSet).done > 0 ? 0 : 1;
  let streak = 0;
  for(let i=startOffset; i<3650; i++){
    if(dayStats(tasks, dateOffset(i), completionsSet).done > 0) streak++;
    else break;
  }
  return streak;
}
