// Módulo separado (fora das abas do dia a dia): visualiza e gerencia vínculos entre Metas
// e Tarefas. `data.links` guarda só os vínculos MANUAIS; os automáticos (goal_id,
// anchor_task_id) nunca são duplicados ali — computeGraph() os gera na hora, a partir dos
// dados que já existem. `type` já aceita 'nota' no modelo, pra um módulo futuro, mesmo
// sem essa funcionalidade existir ainda.
//
// Ao contrário dos outros módulos, este não se inscreve na store pra re-renderizar
// automaticamente: o grafo só é (re)desenhado por ação direta do usuário aqui dentro
// (abrir a tela, criar/remover um vínculo) — mesmo comportamento de antes da separação em
// módulos.
import { uid } from './pure.js';
import { getData, save } from './store.js';
import { escapeHtml } from './ui.js';

let selectedConnKey = null;

function findGoal(id){
  for(const key of ['longo','medio','curto']){
    const g = (getData().goals[key] || []).find(x=>x.id===id);
    if(g) return { goal: g, key };
  }
  return null;
}

function splitKey(key){
  const i = key.indexOf(':');
  return [key.slice(0,i), key.slice(i+1)];
}

function nodeFromKey(key){
  const [type, id] = splitKey(key);
  if(type === 'meta'){
    const found = findGoal(id);
    return found ? { type:'meta', id, key, text: found.goal.text } : null;
  }
  if(type === 'tarefa'){
    const t = getData().tasks.find(x=>x.id===id);
    return t ? { type:'tarefa', id, key, text: t.text, priority: t.priority, done: t.done } : null;
  }
  return null; // 'nota' — reservado pra um módulo futuro, ainda não existe
}

// Todas as metas + tarefas classificadas (com data), pra buscar como alvo de um vínculo manual.
function allLinkableItems(){
  const items = [];
  getData().tasks.forEach(t=>{
    if(t.date) items.push({ type:'tarefa', id:t.id, key:`tarefa:${t.id}`, text:t.text });
  });
  ['longo','medio','curto'].forEach(key=>{
    (getData().goals[key] || []).forEach(g=> items.push({ type:'meta', id:g.id, key:`meta:${g.id}`, text:g.text }));
  });
  return items;
}

// Chamada por tasks.js/goals.js ao excluir uma tarefa/meta, pra não deixar vínculo órfão.
export function pruneLinksReferencing(type, id){
  const data = getData();
  if(!data.links || !data.links.length) return;
  data.links = data.links.filter(l =>
    !((l.from.type===type && l.from.id===id) || (l.to.type===type && l.to.id===id))
  );
}

// Monta nós + arestas (automáticas e manuais). Só entram no grafo itens que têm pelo
// menos uma conexão — nada isolado aparece, pra manter a visualização limpa.
function computeGraph(){
  const data = getData();
  const nodes = new Map();
  const edges = [];

  function ensureNode(type, id){
    const key = `${type}:${id}`;
    if(nodes.has(key)) return key;
    const node = nodeFromKey(key);
    if(!node) return null;
    nodes.set(key, node);
    return key;
  }

  data.tasks.forEach(t=>{
    if(t.goal_id){
      const gKey = ensureNode('meta', t.goal_id);
      const tKey = ensureNode('tarefa', t.id);
      if(gKey && tKey) edges.push({ from: tKey, to: gKey, kind:'auto', label:null });
    }
    if(t.anchor_task_id){
      const aKey = ensureNode('tarefa', t.anchor_task_id);
      const tKey = ensureNode('tarefa', t.id);
      if(aKey && tKey) edges.push({ from: tKey, to: aKey, kind:'auto', label:null });
    }
  });

  (data.links || []).forEach(link=>{
    const fromKey = ensureNode(link.from.type, link.from.id);
    const toKey = ensureNode(link.to.type, link.to.id);
    if(fromKey && toKey) edges.push({ from: fromKey, to: toKey, kind:'manual', label: link.label || null, linkId: link.id });
  });

  return { nodes: [...nodes.values()], edges };
}

function connectionsForNode(key, edges){
  return edges.filter(e => e.from === key || e.to === key).map(e => ({
    ...e, otherKey: e.from === key ? e.to : e.from
  }));
}

// Layout de força simples e estático: roda um número fixo de iterações uma vez só
// (repulsão entre nós + mola nas arestas + centralização leve) e desenha a posição
// final — sem simulação contínua, sem recalcular depois.
function layoutGraph(nodes, edges, width, height){
  const n = nodes.length;
  if(n === 0) return;
  const idx = new Map(nodes.map((node,i)=>[node.key,i]));
  const pos = nodes.map((node,i)=>({
    x: width/2 + Math.cos(i/n*2*Math.PI) * Math.min(width,height)*0.32,
    y: height/2 + Math.sin(i/n*2*Math.PI) * Math.min(width,height)*0.32,
    vx: 0, vy: 0
  }));
  const edgeIdx = edges
    .map(e=>({ a: idx.get(e.from), b: idx.get(e.to) }))
    .filter(e => e.a !== undefined && e.b !== undefined);

  const REPEL = 2600, SPRING_LEN = 110, SPRING_K = 0.02, CENTER_K = 0.01, DAMPING = 0.85;

  for(let iter=0; iter<250; iter++){
    for(let i=0;i<n;i++){
      for(let j=i+1;j<n;j++){
        const dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
        const distSq = dx*dx + dy*dy || 0.01;
        const dist = Math.sqrt(distSq);
        const force = REPEL / distSq;
        const fx = (dx/dist) * force, fy = (dy/dist) * force;
        pos[i].vx += fx; pos[i].vy += fy;
        pos[j].vx -= fx; pos[j].vy -= fy;
      }
    }
    edgeIdx.forEach(({a,b})=>{
      const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y;
      const dist = Math.sqrt(dx*dx+dy*dy) || 0.01;
      const diff = dist - SPRING_LEN;
      const fx = (dx/dist) * diff * SPRING_K, fy = (dy/dist) * diff * SPRING_K;
      pos[a].vx += fx; pos[a].vy += fy;
      pos[b].vx -= fx; pos[b].vy -= fy;
    });
    for(let i=0;i<n;i++){
      pos[i].vx += (width/2 - pos[i].x) * CENTER_K;
      pos[i].vy += (height/2 - pos[i].y) * CENTER_K;
      pos[i].vx *= DAMPING; pos[i].vy *= DAMPING;
      pos[i].x += pos[i].vx; pos[i].y += pos[i].vy;
    }
  }

  const margin = 36;
  pos.forEach(p=>{
    p.x = Math.max(margin, Math.min(width-margin, p.x));
    p.y = Math.max(margin, Math.min(height-margin, p.y));
  });
  nodes.forEach((node,i)=>{ node.x = pos[i].x; node.y = pos[i].y; });
}

function truncateLabel(text, max){
  return text.length > max ? text.slice(0, max-1)+'…' : text;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function renderConnectionsGraph(){
  const { nodes, edges } = computeGraph();
  const svg = document.getElementById('connections-svg');
  const emptyEl = document.getElementById('connections-empty');
  svg.innerHTML = '';

  if(nodes.length === 0){
    emptyEl.style.display = 'flex';
    svg.style.display = 'none';
    return;
  }
  emptyEl.style.display = 'none';
  svg.style.display = 'block';

  const width = svg.clientWidth || 800;
  const height = svg.clientHeight || 500;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

  layoutGraph(nodes, edges, width, height);
  const nodeByKey = new Map(nodes.map(n=>[n.key, n]));

  const edgesGroup = document.createElementNS(SVG_NS, 'g');
  edges.forEach(e=>{
    const a = nodeByKey.get(e.from), b = nodeByKey.get(e.to);
    if(!a || !b) return;
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
    line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
    line.setAttribute('class', 'conn-edge');
    edgesGroup.appendChild(line);
  });
  svg.appendChild(edgesGroup);

  const nodesGroup = document.createElementNS(SVG_NS, 'g');
  nodes.forEach(node=>{
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'conn-node');
    g.setAttribute('transform', `translate(${node.x},${node.y})`);
    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('r', 16);
    circle.setAttribute('class', `conn-circle ${node.type==='meta' ? 'conn-meta' : 'conn-p-'+node.priority}`);
    g.appendChild(circle);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('class', 'conn-label');
    label.setAttribute('y', 30);
    label.textContent = truncateLabel(node.text, 16);
    g.appendChild(label);
    g.addEventListener('click', ()=>{
      selectedConnKey = node.key;
      renderConnectionsPanel();
    });
    nodesGroup.appendChild(g);
  });
  svg.appendChild(nodesGroup);
}

function renderConnectionsPanel(){
  const panel = document.getElementById('connections-panel');
  if(!selectedConnKey){ panel.classList.remove('open'); return; }
  const node = nodeFromKey(selectedConnKey);
  if(!node){ selectedConnKey = null; panel.classList.remove('open'); return; }
  panel.classList.add('open');

  const { edges } = computeGraph();
  const conns = connectionsForNode(selectedConnKey, edges);
  const content = document.getElementById('connections-panel-content');
  content.innerHTML = `
    <h3 class="conn-panel-title">${escapeHtml(node.text)}</h3>
    <div class="conn-panel-type">${node.type === 'meta' ? 'Meta' : 'Tarefa'}${node.type==='tarefa' && node.priority ? ' · '+node.priority : ''}</div>
    <div class="conn-panel-links">
      ${conns.length ? conns.map(c=>{
        const other = nodeFromKey(c.otherKey);
        const otherLabel = other ? escapeHtml(other.text) : 'item removido';
        return `
          <div class="conn-link-row">
            <span class="conn-link-label">${otherLabel}${c.label ? ` <em>(${escapeHtml(c.label)})</em>` : ''}</span>
            ${c.kind === 'manual' ? `<button class="conn-link-remove" data-link-id="${c.linkId}" aria-label="Remover vínculo">×</button>` : '<span class="conn-link-auto">auto</span>'}
          </div>
        `;
      }).join('') : '<div class="empty-goal">Sem conexões ainda.</div>'}
    </div>
    <button type="button" id="conn-add-btn" class="conn-add-btn">+ Conectar</button>
    <div id="conn-add-form" class="conn-add-form" style="display:none;">
      <input type="text" id="conn-search" placeholder="Buscar meta ou tarefa..." autocomplete="off" aria-label="Buscar meta ou tarefa">
      <div id="conn-search-results" class="conn-search-results"></div>
      <input type="text" id="conn-label-input" placeholder="Rótulo (opcional): ex. depende de" aria-label="Rótulo do vínculo (opcional)">
      <div class="conn-add-actions">
        <button type="button" id="conn-add-cancel">Cancelar</button>
      </div>
    </div>
  `;

  content.querySelectorAll('.conn-link-remove').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      getData().links = getData().links.filter(l=>l.id!==btn.dataset.linkId);
      save();
      renderConnectionsGraph();
      renderConnectionsPanel();
    });
  });

  document.getElementById('conn-add-btn').addEventListener('click', ()=>{
    document.getElementById('conn-add-form').style.display = 'block';
    document.getElementById('conn-search').focus();
  });
  document.getElementById('conn-add-cancel').addEventListener('click', ()=>{
    document.getElementById('conn-add-form').style.display = 'none';
  });
  document.getElementById('conn-search').addEventListener('input', e=>{
    const q = e.target.value.trim().toLowerCase();
    const results = document.getElementById('conn-search-results');
    results.innerHTML = '';
    if(!q) return;
    allLinkableItems()
      .filter(it => it.key !== selectedConnKey && it.text.toLowerCase().includes(q))
      .slice(0, 8)
      .forEach(it=>{
        const row = document.createElement('div');
        row.className = 'conn-search-row';
        row.textContent = `${it.type==='meta' ? 'Meta: ' : 'Tarefa: '}${it.text}`;
        row.addEventListener('click', ()=>{
          const label = document.getElementById('conn-label-input').value.trim();
          createManualLink(selectedConnKey, it.key, label);
          renderConnectionsGraph();
          renderConnectionsPanel();
        });
        results.appendChild(row);
      });
  });
}

function createManualLink(fromKey, toKey, label){
  const [fromType, fromId] = splitKey(fromKey);
  const [toType, toId] = splitKey(toKey);
  const data = getData();
  const exists = (data.links || []).some(l =>
    (l.from.type===fromType && l.from.id===fromId && l.to.type===toType && l.to.id===toId) ||
    (l.from.type===toType && l.from.id===toId && l.to.type===fromType && l.to.id===fromId)
  );
  if(exists) return;
  data.links = data.links || [];
  data.links.push({ id: uid(), from:{type:fromType,id:fromId}, to:{type:toType,id:toId}, label: label || null });
  save();
}

export function initConnections(){
  document.getElementById('connections-open-btn').addEventListener('click', ()=>{
    document.getElementById('connections-screen').classList.add('open');
    selectedConnKey = null;
    renderConnectionsGraph();
    renderConnectionsPanel();
  });
  document.getElementById('connections-back').addEventListener('click', ()=>{
    document.getElementById('connections-screen').classList.remove('open');
  });
  document.getElementById('connections-panel-close').addEventListener('click', ()=>{
    selectedConnKey = null;
    renderConnectionsPanel();
  });
}
