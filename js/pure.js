// Funções puras: sem DOM, sem Firebase, sem estado global escondido. Tudo que essas
// funções precisam vem por parâmetro (tasks, data, etc.) e o resultado depende só desses
// parâmetros — por isso são as únicas deste app testadas com `node --test` (ver tests/).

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

// ---- Fábrica de Tarefa ----
// Todo campo tem um default aqui, então nenhum ponto de criação (addTask, captura rápida,
// classificação, migração, importação) precisa repetir essa lista. `partial` pode trazer
// qualquer subconjunto de campos (inclusive `id`, pra reaproveitar num objeto já
// existente) — o que não vier em `partial` cai no default.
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
    completions: {},
    anchor_task_id: null,
    dificil: false,
    subtasks: []
  }, partial || {});
}

// Preenche campos novos (goal_id, created) em dados salvos antes dessas funcionalidades
// existirem, e qualquer campo ausente de uma tarefa importada/antiga. Muta `data` (e os
// objetos dentro dele) em vez de devolver uma cópia — é assim que todo chamador já espera
// usá-la (loadLocalCache, onSnapshot, import).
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

// ---- Recorrência ----
// Uma tarefa com frequency !== 'none' é um "modelo": a lista de tasks guarda só ela (nunca
// duplica), e as ocorrências em outros dias são geradas na hora (renderização), nunca
// salvas. Cada ocorrência tem seu próprio "done" via completions[data], exceto a data
// original da tarefa (t.date), que continua usando o campo done normal — assim tarefas
// não-recorrentes (frequency:'none', o padrão) continuam funcionando exatamente como antes.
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

// Instância "renderizável" de uma tarefa para uma data específica: mesmos campos do
// modelo, só o `done` muda conforme a data (raiz usa t.done; as demais usam completions).
export function instanceFor(t, dateStr){
  const isRoot = dateStr === t.date;
  const done = isRoot ? !!t.done : !!(t.completions && t.completions[dateStr]);
  return Object.assign({}, t, { done, _occurrence: dateStr, _isRoot: isRoot });
}

export function tasksForDate(tasks, dateStr){
  return tasks.filter(t => occursOn(t, dateStr)).map(t => instanceFor(t, dateStr));
}

// Horário efetivo pra ordenar na timeline: se ancorada, horário da âncora + 5min (só um
// nível — a âncora da âncora, se existir, é ignorada, pra não ter encadeamento/ciclo).
export function effectiveTime(tasks, t){
  if(t.anchor_task_id){
    const anchor = tasks.find(x=>x.id===t.anchor_task_id);
    if(anchor && anchor.time) return addMinutes(anchor.time, 5);
  }
  return t.time;
}

// ---- Metas ----
const SEVEN_DAYS_MS = 7*24*60*60*1000;

// Próxima tarefa futura (ou de hoje), não concluída, vinculada a essa meta.
export function nextStepFor(tasks, goalId){
  const candidates = tasks.filter(t => t.goal_id === goalId && !t.done && t.date && t.date >= todayStr());
  if(candidates.length === 0) return null;
  candidates.sort((a,b)=> a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date));
  return candidates[0];
}

// Meta sem próximo passo há mais de 7 dias desde a criação: sobe para o topo da coluna (só na exibição).
export function needsBoost(tasks, g){
  return !nextStepFor(tasks, g.id) && (Date.now() - g.created > SEVEN_DAYS_MS);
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

export function dayStats(tasks, dateStr){
  const dayTasks = tasksForDate(tasks, dateStr).filter(isCommitment);
  return { date: dateStr, done: dayTasks.filter(t=>t.done).length, total: dayTasks.length };
}

export function weekStats(tasks){
  let done = 0, total = 0;
  for(let i=0;i<7;i++){
    const s = dayStats(tasks, dateOffset(i));
    done += s.done; total += s.total;
  }
  return { done, total };
}

// Mesmo cálculo de constância dos últimos 7 dias, quebrado por categoria — usado na aba Revisão.
export function weekStatsByPriority(tasks){
  const cats = { alta:{done:0,total:0}, media:{done:0,total:0}, baixa:{done:0,total:0} };
  for(let i=0;i<7;i++){
    tasksForDate(tasks, dateOffset(i)).forEach(t=>{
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
export function computeStreak(tasks){
  const startOffset = dayStats(tasks, todayStr()).done > 0 ? 0 : 1;
  let streak = 0;
  for(let i=startOffset; i<3650; i++){
    if(dayStats(tasks, dateOffset(i)).done > 0) streak++;
    else break;
  }
  return streak;
}
