# Agenda — Rotina & Metas

App pessoal de agenda: rotina diária por horário, lembretes, calendário do mês, metas de longo/médio/curto prazo e um grafo de conexões entre elas. Interface e lógica em HTML, CSS e JavaScript puro (sem Node, sem build, só módulos ES nativos) — a sincronização entre aparelhos usa Firebase (Auth + Firestore), com persistência offline nativa do próprio SDK.

## Arquivos

- `index.html` — só marcação; carrega `css/app.css` e `js/main.js`
- `css/app.css` — todo o visual do app
- `js/` — a lógica, em módulos ES:
  - `pure.js` — funções puras (sem DOM, sem Firebase): recorrência, constância/streak, migração de dados. É o único módulo com testes automatizados (ver `tests/`).
  - `firebase.js` — único módulo que importa o SDK do Firebase (Auth + Firestore, com cache local persistente)
  - `store.js` — índices em memória (tasksById, goalsById, linksById, completionsSet + os derivados tasksByGoal/anchoredBy), mantidos por um `onSnapshot` por coleção, e a API de escrita granular (um documento por vez, nunca mais um documento único reescrito inteiro) + pub/sub: toda escrita notifica os módulos de UI inscritos, que se re-renderizam
  - `migration.js` — migração automática, única e idempotente do modelo antigo (schemaVersion 1) pro atual (schemaVersion 2), disparada no login
  - `download.js` — helper de download de arquivo (usado por `ui.js` e `migration.js`)
  - `tasks.js`, `goals.js`, `calendar.js`, `review.js`, `connections.js`, `capture.js` — uma aba/funcionalidade cada (Hoje, Metas, Calendário, Revisão, Conexões, captura rápida)
  - `ui.js` — cabeçalho, abas, autenticação, indicador de constância, menu de exportar/importar
  - `main.js` — ponto de entrada: inicializa cada módulo, liga a autenticação
- `tests/` — testes automatizados das funções puras (`node --test`, sem dependências)
- `package.json` — só pra rodar os testes (`npm test`); o app em si não precisa de `npm install`
- `manifest.json` — descreve o app para o celular poder "instalar" (nome, ícone, cores)
- `service-worker.js` — permite o app carregar offline e ser instalado como PWA
- `firestore.rules` — regras de acesso e validação do Firestore (ver "Modelo de dados" abaixo)
- `firebase.json` / `.firebaserc` — configuração do Firebase CLI, só para o deploy das regras (ver "Publicar as regras do Firestore")
- `icon-192.png` / `icon-512.png` — ícones do app

Os dados (tarefas, metas, vínculos, conclusões) são salvos no Firestore, na conta com a qual você fizer login (e-mail/senha ou Google) — por isso sincronizam entre aparelhos em tempo real. O próprio SDK do Firestore mantém um cache local persistente (IndexedDB): o app abre instantaneamente a partir dele, mesmo offline, e uma edição feita offline fica pendente e sincroniza sozinha quando a conexão voltar — sem depender de nenhum cache próprio em `localStorage` (que hoje só guarda a preferência de "Foco do dia"). Sem login, o app não tem onde guardar dados.

---

## Modelo de dados (Firestore)

Desde a migração pra subcoleções (schemaVersion 2), cada conta é:

```
users/{uid}                          — metadados, não os dados em si
  { schemaVersion: 2, createdAt, migration: { status, startedAt?, finishedAt? },
    tasks?, goals?, links? }         — campos legados (schemaVersion 1), preservados
                                        de propósito como backup extra; o app não lê
                                        mais daqui, só grava/lê deles durante a migração

users/{uid}/tasks/{taskId}
  { date, time, priority, text, done, goal_id, frequency, days, anchor_task_id,
    dificil, subtasks: [{id,text,done}] }
  — `done` só importa pra tarefa NÃO recorrente (frequency:'none'). Pra recorrente,
    `done` não é gravado: toda ocorrência concluída (inclusive a da data raiz) é um
    documento em completions — ver abaixo.

users/{uid}/goals/{goalId}
  { horizon: 'longo'|'medio'|'curto', text, done, created }

users/{uid}/links/{linkId}
  { from: {type,id}, to: {type,id}, label }
  — type é 'meta'|'tarefa'|'nota' (nota reservada, nenhum fluxo cria esse tipo ainda)

users/{uid}/completions/{taskId_AAAA-MM-DD}
  { taskId, date }
  — a EXISTÊNCIA do documento é a conclusão: marcar cria, desmarcar apaga. Por isso a
    coleção só cresce com ocorrências de fato concluídas.
```

**Como o app lê isso:** um `onSnapshot` por coleção (`tasks`, `goals`, `links`), sempre a
coleção inteira — e um `onSnapshot` só de `completions` com `date >= hoje - 120 dias`
(cobre os últimos ~4 meses e todo o futuro). Se o Calendário for aberto num mês mais
antigo que isso, o app faz uma busca pontual (não um listener) só daquele mês e funde o
resultado em memória. Tudo isso fica em índices (`tasksById`, `goalsById`, `tasksByGoal`,
`anchoredBy` etc.) dentro de `js/store.js`, reconstruídos a cada atualização de uma
coleção — nenhuma tela faz `.find()` num array a cada render.

**Como o app escreve:** nunca mais um documento único reescrito inteiro. Cada ação grava
só o documento que mudou (`setDoc`/`updateDoc`/`deleteDoc`), e operações em lote (a
migração, "Substituir tudo" na importação) usam `writeBatch`, no máximo 500 operações por
lote (limite do Firestore).

**Migração:** acontece uma vez, sozinha, no primeiro login depois de instalar esta
versão — não precisa fazer nada manualmente. Se a conta ainda tiver os campos antigos em
`users/{uid}` (schemaVersion 1), o app baixa um backup automático desses dados, copia tudo
pras subcoleções (reaproveitando os ids existentes) e só então marca `schemaVersion: 2`.
Os campos antigos **não são apagados** nesta versão — ficam no documento como uma segunda
rede de segurança. É segura contra executar duas vezes (não faz nada se já estiver
migrado) e contra dois aparelhos migrarem ao mesmo tempo (um trava a migração numa
transação; o outro desiste e só espera as coleções aparecerem).

---

## 1. Testar localmente antes de publicar

Não precisa de nada instalado além de um navegador. Duas formas:

**A. Abrir direto**
Dê duplo clique em `index.html`. O app funciona, mas o "Instalar como app" e o modo offline (service worker) só funcionam quando servido por `http://` ou `https://` — não por `file://`.

**B. Rodar um servidor local (recomendado para testar tudo)**
Se tiver Python instalado:
```bash
cd agenda-app
python3 -m http.server 8000
```
Depois abra `http://localhost:8000` no navegador.

Ou, no VS Code, instale a extensão **Live Server** e clique em "Go Live" com `index.html` aberto.

---

## Testes automatizados

As funções puras (`js/pure.js` — recorrência, constância/streak, migração de dados) têm testes em `tests/`, usando só o runner de testes embutido do Node (`node --test`), sem nenhuma dependência pra instalar:

```bash
cd agenda-app
node --test
```

(ou `npm test`, que roda o mesmo comando). Isso testa só a lógica pura — não substitui testar o app de verdade no navegador (próxima seção) antes de publicar uma mudança.

---

## Publicar as regras do Firestore

> **⚠️ Publique as regras novas ANTES de publicar o client novo.** O client desta versão
> grava nas subcoleções (`tasks`, `goals`, `links`, `completions`); se as regras do
> Firestore ainda forem as antigas (só o documento `users/{uid}`), toda escrita nas
> subcoleções vai ser recusada (sem regra explícita, o Firestore nega por padrão) e o app
> vai parecer travado pra quem logar antes da regra estar no ar. A ordem correta é sempre:
> 1) publicar `firestore.rules`, 2) só depois publicar o `index.html`/`js/` novos.

Este repositório já tem `firebase.json` e `.firebaserc` (projeto `mind-ae32c`) apontando
pra `firestore.rules` — falta só autenticar e rodar o deploy, pelo Firebase CLI (via
`npx`, não precisa instalar nada global):

```bash
cd agenda-app
npx firebase-tools login      # abre o navegador pra autenticar com a conta do projeto
npx firebase-tools deploy --only firestore:rules
```

Alternativa sem CLI: copiar o conteúdo de `firestore.rules` e colar direto no Firebase
Console → Firestore Database → Regras → Publicar.

**Este comando não foi executado por mim** — publicar regras afeta o banco de produção
imediatamente para todo mundo que usa o app, então isso fica pra você decidir quando
rodar.

---

## 2. Publicar online (para acessar pelo celular)

Para instalar como app no celular, o site precisa estar em HTTPS. A forma mais simples e gratuita é o **GitHub Pages**.

### Passo a passo — GitHub Pages

1. Crie uma conta no [github.com](https://github.com) (se ainda não tiver).
2. Crie um repositório novo (ex: `agenda-app`), público.
3. Suba a pasta inteira (`index.html`, `css/`, `js/`, `manifest.json`, `service-worker.js`, `icon-192.png`, `icon-512.png` — `tests/`/`package.json` não precisam ir pro site publicado, mas não tem problema se forem) para o repositório:
   - Pelo site: botão **"Add file" → "Upload files"**, arraste os arquivos (inclusive as pastas `css` e `js`), clique em **Commit changes**.
   - Ou pelo terminal, se preferir Git:
     ```bash
     cd agenda-app
     git init
     git add .
     git commit -m "primeira versão da agenda"
     git branch -M main
     git remote add origin https://github.com/SEU_USUARIO/agenda-app.git
     git push -u origin main
     ```
4. No repositório, vá em **Settings → Pages**.
5. Em **Source**, selecione a branch `main` e a pasta `/ (root)`. Clique em **Save**.
6. Aguarde 1–2 minutos. Seu app estará em:
   `https://SEU_USUARIO.github.io/agenda-app/`

### Alternativas ao GitHub Pages
- **Netlify** (netlify.com): arraste a pasta inteira na área de deploy do site — fica pronto em segundos, sem precisar de Git.
- **Vercel** (vercel.com): conecta direto num repositório GitHub e publica automaticamente a cada mudança.

Qualquer uma das três funciona igual para este app, já que ele não tem backend.

---

## 3. Instalar no celular como se fosse um app

### Android (Chrome)
1. Abra a URL publicada (ex: `https://SEU_USUARIO.github.io/agenda-app/`) no Chrome.
2. Toque no menu (⋮) no canto superior direito.
3. Toque em **"Instalar app"** (ou "Adicionar à tela inicial").
4. Confirme. O ícone aparece na tela inicial e abre em tela cheia, sem a barra do navegador.

### iPhone (Safari)
1. Abra a URL no Safari (precisa ser Safari, não Chrome, para essa opção aparecer).
2. Toque no ícone de **compartilhar** (quadrado com seta para cima).
3. Toque em **"Adicionar à Tela de Início"**.
4. Confirme o nome e toque em **Adicionar**.

Depois disso, o app abre como qualquer outro instalado: ícone próprio, sem barra de endereço, e funciona mesmo com internet instável (graças ao service worker).

---

## Observações importantes

- **Dados sincronizam entre aparelhos** desde que você faça login com a mesma conta (e-mail/senha ou Google) em cada um — a sincronização é em tempo real via Firestore, com cache offline persistente (ver "Modelo de dados" acima). Sem login, o app não guarda nada.
- **Backup/exportar/importar:** no menu "⋯" ao lado do seu e-mail (cabeçalho, só aparece logado), "Exportar dados" baixa um `agenda-backup-AAAA-MM-DD.json` com tudo (tarefas, metas, vínculos, conclusões — schemaVersion 2). "Importar dados" lê um desses arquivos (ou um antigo, schemaVersion 1) e deixa escolher entre mesclar com o que já existe (por id) ou substituir tudo — nesse segundo caso, o app baixa automaticamente um backup do estado atual antes de apagar, como rede de segurança.
- **Regras de acesso:** `firestore.rules` restringe cada conta às próprias subcoleções, com validação moderada de alguns campos (prioridade, frequência, texto, tipo de vínculo). `firebase.json`/`.firebaserc` já apontam pro deploy via CLI — ver "Publicar as regras do Firestore" acima. **Importante:** sempre publique as regras antes do client que as usa.
- **Histórico de conclusões além de 120 dias:** por padrão o app só mantém em memória os últimos 120 dias + o futuro; abrir o Calendário num mês mais antigo busca esse mês específico sob demanda. "Exportar dados" sempre busca o histórico completo direto do servidor, não só o que está em memória.
- **A cada deploy, suba `APP_VERSION` em `service-worker.js`.** Essa constante entra no nome do cache (`agenda-cache-${APP_VERSION}`); sem subi-la, quem já tem o app instalado pode continuar vendo a versão antiga por um bom tempo, porque o navegador só troca de cache quando percebe um nome novo. O HTML/JS/CSS do próprio app usa estratégia *network-first* (tenta a rede primeiro, só cai pro cache se estiver offline), então isso já reduz bastante o problema — mas subir `APP_VERSION` a cada publicação é o que garante a limpeza do cache antigo no `activate` e evita qualquer resíduo de versão anterior.
- **HTTPS é obrigatório** para instalar como app — por isso o passo de publicar online é necessário; não dá para instalar direto do arquivo local no celular.
