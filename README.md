# Agenda — Rotina & Metas

App pessoal de agenda: rotina diária por horário, lembretes, calendário do mês, metas de longo/médio/curto prazo e um grafo de conexões entre elas. Interface e lógica em HTML, CSS e JavaScript puro (sem Node, sem build, só módulos ES nativos) — a sincronização entre aparelhos usa Firebase (Auth + Firestore).

## Arquivos

- `index.html` — só marcação; carrega `css/app.css` e `js/main.js`
- `css/app.css` — todo o visual do app
- `js/` — a lógica, em módulos ES:
  - `pure.js` — funções puras (sem DOM, sem Firebase): recorrência, constância/streak, migração de dados. É o único módulo com testes automatizados (ver `tests/`).
  - `firebase.js` — único módulo que importa o SDK do Firebase (Auth + Firestore)
  - `store.js` — estado compartilhado (tarefas/metas/vínculos) + pub/sub: toda mutação notifica os módulos de UI inscritos, que se re-renderizam
  - `tasks.js`, `goals.js`, `calendar.js`, `review.js`, `connections.js`, `capture.js` — uma aba/funcionalidade cada (Hoje, Metas, Calendário, Revisão, Conexões, captura rápida)
  - `ui.js` — cabeçalho, abas, autenticação, indicador de constância, menu de exportar/importar
  - `main.js` — ponto de entrada: carrega o cache local, inicializa cada módulo, liga a autenticação
- `tests/` — testes automatizados das funções puras (`node --test`, sem dependências)
- `package.json` — só pra rodar os testes (`npm test`); o app em si não precisa de `npm install`
- `manifest.json` — descreve o app para o celular poder "instalar" (nome, ícone, cores)
- `service-worker.js` — permite o app carregar offline e ser instalado como PWA
- `firestore.rules` — regra do Firestore: cada usuário só lê/escreve o próprio documento (`users/{uid}`)
- `icon-192.png` / `icon-512.png` — ícones do app

Os dados (tarefas, lembretes, metas, conexões) são salvos no Firestore, na conta com a qual você fizer login (e-mail/senha ou Google) — por isso sincronizam entre aparelhos. Uma cópia fica também no `localStorage` do navegador, usada como cache local e fallback offline (o app mostra essa cópia instantaneamente ao abrir, e assume o Firestore como fonte de verdade assim que o login resolver). Sem login, os dados ficam só nesse cache local do navegador.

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

- **Dados sincronizam entre aparelhos** desde que você faça login com a mesma conta (e-mail/senha ou Google) em cada um — a sincronização é em tempo real via Firestore. Sem login, cada aparelho guarda sua própria cópia só localmente.
- **Backup/exportar/importar:** no menu "⋯" ao lado do seu e-mail (cabeçalho, só aparece logado), "Exportar dados" baixa um `agenda-backup-AAAA-MM-DD.json` com tudo (tarefas, metas, vínculos). "Importar dados" lê um desses arquivos e deixa escolher entre mesclar com o que já existe (por id) ou substituir tudo — nesse segundo caso, o app baixa automaticamente um backup do estado atual antes de sobrescrever, como rede de segurança.
- **Regras de acesso:** `firestore.rules` restringe cada conta ao próprio documento. Qualquer alteração nesse arquivo precisa ser publicada manualmente no Firebase Console (Firestore → Regras) — este repositório não tem `firebase.json`/CLI configurado para deploy automático.
- **A cada deploy, suba `APP_VERSION` em `service-worker.js`.** Essa constante entra no nome do cache (`agenda-cache-${APP_VERSION}`); sem subi-la, quem já tem o app instalado pode continuar vendo a versão antiga por um bom tempo, porque o navegador só troca de cache quando percebe um nome novo. O HTML/JS/CSS do próprio app usa estratégia *network-first* (tenta a rede primeiro, só cai pro cache se estiver offline), então isso já reduz bastante o problema — mas subir `APP_VERSION` a cada publicação é o que garante a limpeza do cache antigo no `activate` e evita qualquer resíduo de versão anterior.
- **HTTPS é obrigatório** para instalar como app — por isso o passo de publicar online é necessário; não dá para instalar direto do arquivo local no celular.
