// Migração única, automática, no login: se o usuário ainda está no modelo antigo
// (schemaVersion 1 — tasks/goals/links em arrays dentro de users/{uid}), copia tudo pras
// subcoleções novas (schemaVersion 2) e só então marca a migração como concluída.
//
// Idempotente e segura contra dois aparelhos migrando ao mesmo tempo: o próprio
// users/{uid} guarda migration.status ('running'|'done') e o aparelho que for migrar
// precisa primeiro "trancar" esse status numa transação — se outro aparelho já estiver
// migrando (status 'running' e recente), este desiste e deixa o outro terminar (as
// coleções vão aparecer via onSnapshot normalmente, incrementalmente, conforme o outro
// aparelho grava).
import { migrateData, migrateTasksV1toV2, flattenLegacyGoals, completionKey } from './pure.js';
import { downloadJson } from './download.js';
import { getUserMetaOnce, runUserMetaTransaction, commitBatch } from './firebase.js';

export const CURRENT_SCHEMA_VERSION = 2;

// Se uma migração ficar "running" por mais que isso sem terminar (aba fechada, app
// crashou, etc.), um novo login pode retomar — do zero, já que cada escrita é
// idempotente (mesmo id, mesmo valor final).
const STALE_LOCK_MS = 10 * 60 * 1000;

function isStaleRunningLock(migration){
  return migration && migration.status === 'running'
    && typeof migration.startedAt === 'number'
    && (Date.now() - migration.startedAt) > STALE_LOCK_MS;
}

function buildLegacyBackupPayload(meta){
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    tasks: meta.tasks || [],
    goals: meta.goals || { longo: [], medio: [], curto: [] },
    links: meta.links || []
  };
}

async function runMigrationBody(uid, meta){
  const hasLegacyData = !!(meta && (meta.tasks || meta.goals || meta.links));
  if(!hasLegacyData){
    // Conta nova, nunca teve dados no modelo antigo — não há nada pra copiar.
    await runUserMetaTransaction(uid, current => ({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      createdAt: (current && current.createdAt) || Date.now(),
      migration: { status: 'done', finishedAt: Date.now() }
    }));
    return;
  }

  // 1) Backup automático do estado legado — antes de qualquer escrita, pra servir de
  //    rede de segurança caso algo dê errado no meio da migração.
  downloadJson(buildLegacyBackupPayload(meta), `agenda-backup-pre-migracao-${new Date().toISOString().slice(0,10)}.json`);

  // 2) Normaliza o shape antigo e separa completions (ver migrateTasksV1toV2).
  const legacyData = {
    tasks: meta.tasks || [],
    goals: meta.goals || { longo: [], medio: [], curto: [] },
    links: meta.links || []
  };
  migrateData(legacyData); // preenche defaults ausentes, igual sempre fez
  const { tasks, completions } = migrateTasksV1toV2(legacyData.tasks);
  const goals = flattenLegacyGoals(legacyData.goals);
  const links = legacyData.links;

  // 3) Grava tudo nas subcoleções, reaproveitando os ids existentes, em lotes de até 500.
  const ops = [];
  tasks.forEach(t=>{
    const { id, ...fields } = t;
    ops.push({ action: 'set', collectionName: 'tasks', id, data: fields });
  });
  completions.forEach(c=>{
    ops.push({ action: 'set', collectionName: 'completions', id: completionKey(c.taskId, c.date), data: c });
  });
  goals.forEach(g=>{
    const { id, ...fields } = g;
    ops.push({ action: 'set', collectionName: 'goals', id, data: fields });
  });
  links.forEach(l=>{
    const { id, ...fields } = l;
    ops.push({ action: 'set', collectionName: 'links', id, data: fields });
  });
  await commitBatch(uid, ops);

  // 4) Só agora marca como concluída — merge (não apaga tasks/goals/links legados do
  //    documento users/{uid}; nesta versão eles ficam, de propósito, como backup extra).
  await runUserMetaTransaction(uid, current => ({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    createdAt: (current && current.createdAt) || Date.now(),
    migration: { status: 'done', startedAt: current && current.migration && current.migration.startedAt, finishedAt: Date.now() }
  }));
}

// Chamada uma vez por login (store.js). Não bloqueia a leitura das coleções — se este
// aparelho perder a corrida pra travar a migração, as coleções vão só aparecer vazias e
// se preencher sozinhas via onSnapshot conforme o aparelho que ganhou for escrevendo.
export async function ensureSchemaV2(uid){
  let meta;
  try{
    meta = await getUserMetaOnce(uid);
  }catch(e){
    console.error('Não foi possível ler os metadados da conta pra checar a migração:', e);
    return;
  }

  if(meta && meta.schemaVersion >= CURRENT_SCHEMA_VERSION) return; // já migrado
  if(meta && meta.migration && meta.migration.status === 'running' && !isStaleRunningLock(meta.migration)){
    return; // outro aparelho está migrando agora
  }

  // Tenta travar. Se perder a corrida (outro aparelho trava primeiro, entre a leitura
  // acima e esta transação), a transação devolve null e desistimos.
  let gotLock;
  try{
    gotLock = await runUserMetaTransaction(uid, current=>{
      if(current && current.schemaVersion >= CURRENT_SCHEMA_VERSION) return null;
      if(current && current.migration && current.migration.status === 'running' && !isStaleRunningLock(current.migration)) return null;
      return { migration: { status: 'running', startedAt: Date.now() } };
    });
  }catch(e){
    console.error('Não foi possível travar a migração:', e);
    return;
  }
  if(!gotLock) return;

  try{
    await runMigrationBody(uid, meta);
  }catch(e){
    // Deixa o status como 'running' — um login futuro tenta de novo depois que o lock
    // ficar "velho" (STALE_LOCK_MS). Cada escrita acima é idempotente (mesmo id, mesmo
    // valor final), então reexecutar a migração do zero é seguro.
    console.error('Migração pra schemaVersion 2 falhou, será retomada num próximo login:', e);
  }
}
