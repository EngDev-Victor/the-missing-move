# THE MISSING MOVE — estado do projeto (handoff)

> Atualizado em 2026-12-11. Este arquivo existe para você (ou outro agente)
> continuar o desenvolvimento em outra máquina sem perder contexto.

## O que é

App local para o jogador **Rakerls** (Chess.com, bullet 1+0) que:

1. sincroniza as partidas públicas do Chess.com automaticamente;
2. analisa cada lance com Stockfish;
3. mostra os erros com a posição real e o lance melhor;
4. gera aula (o que jogou, o que era melhor, por quê, regra e checklist);
5. treina as posições erradas com repetição espaçada;
6. usa o visual escuro/verde do Chess.com.

Roda **no PC do jogador**, sem servidor, sem senha do Chess.com, sem custo.
O login é só o username público; existe fallback de importar PGN.

## Estado atual (importante)

> Sprints 1-8 do app web implementadas (frontend+backend locais). Falta validação
> real em Windows e com dados reais do Chess.com.
>
> MVP web (em construção): login por senha universal + usuário Chess.com,
> modo web com armazenamento local (IndexedDB). Análise no navegador (Stockfish WASM),
> sync web e importação PGN web ainda pendentes.

### Pronto e testado antes
- Pipeline completo de análise: `app/pipeline`, `app/classify`, `app/features`,
  `app/engine`, `app/aggregate`, `app/score`.
- Relatório HTML antigo (`app/report`) funcionando.
- CLI (`app/cli.py`) e testes em `e2e.html`.
- Bugs já corrigidos: geometria de garfo, ordenação de limite no PGN,
  ordenação por rating/data, buckets de relógio, saturação de score,
  travamento de stdin do Stockfish, escolha de binário, partidas corrompidas.

### Construído nesta etapa (backend do app)
- `app/server/db.py` — SQLite, schema (profile, games, moves, events,
  drills, settings, meta), configurações, leitura para as telas.
- `app/server/ingest.py` — API pública do Chess.com + importação de PGN.
- `app/server/analysis.py` — fila em segundo plano com Stockfish, grava
  movimentos/eventos/drills, retoma análise ao abrir.
- `app/server/sync.py` — sincronização automática a cada 5 min enquanto aberto.
- `app/server/aggregate.py` — payloads de Início, Melhorias, Revisão,
  Aberturas, Progresso, Eventos, Treino, Configurações e exportação.
- `app/server/api.py` — FastAPI com todas as rotas.
- `app/server/main.py` — sobe o servidor e abre o navegador.
- `app/coach/lessons.py` — aulas determinísticas a partir dos fatos medidos.
- `app/classify/classifier.py` — agora detecta e detalha garfo de cavalo
  (`knight_fork_king_rook`, `knight_fork_king_queen`, `knight_fork`).
- `app/pipeline/evaluate.py` — enriquecido com FEN antes/depois, melhor
  lance UCI/SAN, linha principal em SAN, mate e nome da abertura.

### Frontend — Sprint 1 concluída
- `app/web/index.html` — shell, sprite de ícones, fonte, meta tags.
- `app/web/styles.css` — tema escuro/verde estilo Chess.com, responsivo
  (sidebar vira barra inferior no celular), tabuleiro decorativo na conexão.
- `app/web/js/api.js` — cliente HTTP com mensagens de erro em português.
- `app/web/js/app.js` — rotas por hash, tela de conexão, navegação
  Início · Melhorias · Revisão · Treino · Configurações, estados vazios,
  modo demonstração (`file://`, `oc-preview://` ou `?demo`), sync simulado.
- `app/server/api.py` — monta `app/web` na raiz depois das rotas `/api/*`.
- Modo demo permite validar todas as telas sem backend rodando.
- Validado no navegador: 5 telas navegam, sem erro de console, sem overflow
  horizontal em 1000px e 600px de largura.

### Sprint 2 concluída — tabuleiro reutilizável
- `app/web/js/board.js` — `TMM_BOARD.create(host, opções)` com FEN,
  orientação brancas/negras, coordenadas, destaque de último lance,
  seleção, xeque, alvos legais, setas SVG e clique/arraste.
  Métodos: `setPosition`, `setOrientation`, `setLastMove`, `setSelected`,
  `setLegalTargets`, `setCheck`, `setArrows`, `setInteractive`, `onMove`,
  `destroy`. Eventos entregam `{from, to, promotion}`.
- `app/web/css/board.css` — casas verde/cinza do Chess.com, peças Unicode
  com contorno, realces, setas e versão mini.
- `app/web/index.html` — carrega `css/board.css` e `js/board.js`.
- Início mostra um mini tabuleiro de exemplo do garfo (Nf3+ com seta).
- Validação local em `boardtest.html` (não é servido pelo app): 64 casas,
  32 peças iniciais, inversão de orientação, clique e2→e4, arraste g1→f3,
  xeque, último lance e seta. Sem erros de console.

### Sprint 3 concluída — Início com dados reais
- `app/web/js/app.js` busca `/api/dashboard` no boot, ao conectar, ao
  atualizar e depois de sincronizar.
- Cards reais: TMM, partidas analisadas, erros (graves/erros) e exercícios.
- Foco recomendado vem do `spotlight`/`patterns` reais: mostra ocorrências,
  partidas, custo em win-probability e monta o mini tabuleiro com a FEN do
  exemplo, seta vermelha no lance jogado e verde no melhor lance.
- Plano de hoje usa o padrão que mais custa pontos e a fila de exercícios.
- Últimas partidas: adversário, cor, abertura, data, resultado, erros e TMM.
  Clicar abre `#/revisao?game=<id>` (a tela completa entra no Sprint 5).
- Estados de carregamento, erro com “Tentar de novo” e vazio (setup).
- Modo demonstração agora traz um dashboard simulado completo (118 partidas,
  padrões, últimas partidas e exemplo de garfo rei + torre).
- Validação no navegador em 600px: 4 cards, 6 partidas, 64 casas, 2 setas,
  sem erro de console e sem overflow horizontal. Navegação pelas 5 telas ok.
- Versão do app atualizada para `0.3.0`.

### Sprint 4 concluída — Melhorias + Aberturas
- `app/web/js/app.js` busca `/api/patterns` e `/api/openings?color=` sob
  demanda ao abrir Melhorias e invalida o cache depois de sync/conectar.
- Resumo no topo: número de padrões, custo total em wp, partidas analisadas
  e ocorrências do garfo rei + torre.
- Card de foco (spotlight) do garfo, com o exemplo real e botão “Ver aula”.
- Lista de padrões ordenada por custo (garfo, peça pendurada, troca ruim,
  mate perdido, pressão de tempo), com barra de participação e ocorrências.
- Aula do padrão selecionado: métricas, gravidade, fase, relógio, exemplo
  jogado × melhor, por quê, regra, checklist e mini tabuleiro com setas.
- Vários exemplos por padrão com seletor; aberturas onde o padrão aparece.
- Aberturas com filtro Todas/Brancas/Negras (busca no backend por cor),
  vitórias/empates/derrotas, erros por jogo, custo em wp, garfos e sugestão.
- Estados de carregamento (skeleton), erro com “Tentar de novo” e vazio.
- Ações: selecionar padrão, trocar exemplo, atualizar, filtrar aberturas,
  abrir aula do garfo e treinar padrão (leva para Treino, Sprint 6).
- `app/web/layouttest.html` — teste local de layout em 1000/760/600/360px.
- Validado em demo: 5 padrões, 2 exemplos no garfo, 64 casas por tabuleiro,
  filtro brancas 4 / negras 3 aberturas, sem overflow em 1000, 600 e 360px,
  sem erro de console.
- Versão do app atualizada para `0.4.0`.

### Sprint 5 concluída — Revisão
- `app/web/js/app.js` ganhou estado/roteamento de revisão (`game` na hash),
  carregamento de `/api/games` e `/api/games/{id}`, e cache por seleção.
- Revisão mostra lista de partidas (resultado, abertura, data, cor, status,
  erros/TMM) e abre o jogo certo a partir de `#/revisao?game=<id>`.
- Painel principal: tabuleiro da posição selecionada (FEN do lance), destaque
  do último lance, setas vermelho/verde no erro (jogado × melhor), navegação
  primeiro/anterior/próximo/último e salto “Erro anterior/Próximo erro”.
- Gráfico de avaliação em SVG por lance (clicável para pular ao lance) com
  marcadores de erro grave/erro/imprecisão e indicador do lance atual.
- Lista de lances clicável (todos / só erros), com marcação de severidade.
- Painel de explicação: lance selecionado, avaliação, jogado/melhor, por quê,
  regra, checklist e linha do engine; lances sem erro mostram contexto.
- Estados cobertos: carregando, erro, sem partidas, análise pendente/erro,
  selecionar lance/partida. Modo demo inclui partidas e replay de exemplo.
- `app/web/styles.css` ganhou layout responsivo da Revisão (lista + tabuleiro
  + gráfico + lances + lição), pills/badges e skeleton.
- `node --check` passou em `app/web/js/app.js`, `board.js` e `api.js`.
  Smoke DOM (demo, `#/revisao?game=118`) confirmou render da lista, tabuleiro,
  gráfico, lances e explicação. Não foi possível validar no browser real/Windows
  neste ambiente (sem binário de navegador Playwright instalado).

### Sprint 6 concluída — Treino
- `app/web/js/app.js` ganhou estado/carregamento de `/api/drills` e envio de
  resposta para `POST /api/drills/{id}/answer`.
- Tela Treino mostra stats reais (fila, aprendidos, precisão, total), carrega
  exercícios devidos e apresenta posição interativa no tabuleiro.
- Usuário responde fazendo lance no tabuleiro (clique/arraste); o app envia o
  UCI, mostra certo/errado, melhor lance, erro original e lição (por quê/regra/
  checklist). Depois avança para o próximo exercício.
- Estados cobertos: carregando, erro, fila vazia, sem exercícios, enviando.
- Modo demo com exercícios simulados e correção local.
- `app/web/styles.css` ganhou layout responsivo do treino.

### Sprint 7 concluída — Configurações
- `app/web/js/app.js`: configurações funcionais (toggle sync automático via
  `/api/settings`, salvar profundidade, importar PGN por arquivo via
  `/api/import/pgn`, reanalisar tudo via `/api/analyze/retry`, limpar análise
  via `/api/reset` com escopo `analysis`, exportar relatório via
  `/api/export/report`).
- UI mostra status real de conta/sync/engine/contagens e mensagens de resultado.
- Modo demo simula ações com segurança (sem backend).
- `app/web/styles.css`: estilos dos campos de import/config.

### Sprint 8 concluída — ABRIR/LEIA-ME
- `ABRIR.bat`: cria venv, instala dependências, roda bootstrap do Stockfish,
  sobe `python -m app.server.main` com `TMM_OPEN_BROWSER=1`.
- `LEIA-ME.txt`: instruções atualizadas para o app web (ABRIR.bat) + fallback PGN.
- `RODAR.bat` mantido como fluxo legado do relatório HTML.

### O que FALTA (validação real)
1. ~~Sprints 1-8 do app web~~ (concluídas no código).
2. **Testar de verdade em Windows** (aqui o shell está bloqueado).
3. **Validar a API** com dados reais do Chess.com (sync/import/análise/drills).
4. Ajustes finos de UX após teste real (textos, bordas, casos vazios).

## Como rodar numa máquina normal (Windows)

```bat
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
rem baixar Stockfish em data\stockfish\stockfish.exe
.venv\Scripts\python -m app.server.main
```

Abra `http://127.0.0.1:8765`.

Para testar sem interface:

```bat
.venv\Scripts\python -m app.cli selftest
.venv\Scripts\python -m app.cli analyze --pgn data\pgn\arquivo.pgn --limit 20 --out relatorio.html
```

## Bloqueios do ambiente onde isto foi escrito

- O shell/PowerShell está bloqueado por política de grupo
  (`os error 1260`), então não foi possível rodar Python, pip, uvicorn nem git.
- O Pyodide do navegador **não tem `sqlite3`** nesta versão, então
  `app/server/db.py`, `ingest.py`, `analysis.py` e `aggregate.py` só foram
  verificados por compilação estática (`compileall`), não executados.
- A API do Chess.com não respondeu desta máquina (reset de conexão).
- O PGN original do Rakerls foi apagado; é preciso baixar de novo.

## Como validar rápido (sem shell)

- `boardtest.html` / `app/web/layouttest.html` validam tabuleiro e larguras
  (1000, 760, 600 e 360px) sem backend.
- `devtest.html` compila todos os `.py` e tenta rodar o fluxo. Ele para no
  `import sqlite3` por causa do Pyodide. Use-o só como compilador.
- `e2e.html` valida o pipeline antigo (classificador, avaliação, relatório)
  com `FakeEngine`/`ScriptedEngine`.
- Para testar o backend de verdade, rode numa máquina com Python normal.

## Decisões que não devem ser desfeitas

- Sem conta própria/senha: a “conta” é o username público do Chess.com.
- “Entrar com Chess.com” parece SSO, mas não pede senha (não existe OAuth
  oficial de terceiros no Chess.com).
- Sincronização automática + PGN manual como fallback.
- Análise em win-probability, conservadora, focada em bullet 1+0.
- Classificação pura e reexecutável a partir das avaliações salvas.
- Garfo de cavalo (rei + torre) é motif de primeira classe, com aula e drill.
- Stack: FastAPI + SQLite + Stockfish + frontend estático servido pelo backend.
- Sem Node, sem PostgreSQL, sem nuvem.

## Estrutura

```
app/
  aggregate/patterns.py       estatísticas e plano de treino
  classify/                   taxonomia, atribuição e classificador
  coach/lessons.py            aulas a partir dos fatos
  core/config.py              caminhos e configurações
  engine/                     wrapper do Stockfish e matemática de eval
  features/see.py             peças penduradas, trocas, garfos
  pipeline/evaluate.py        avaliação lance a lance
  report/                     relatório HTML antigo
  score/tmm.py                índice TMM e projeção de rating
  server/                     backend do app
  web/                        frontend do app
    index.html                shell do app
    styles.css                tema Chess.com
    layouttest.html           teste local de layout responsivo
    css/board.css             estilo do tabuleiro
    js/board.js               tabuleiro reutilizável (Sprint 2)
    js/api.js                 cliente HTTP
    js/app.js                 rotas e telas
  cli.py                      CLI antiga + selftests
data/
  pgn/                        PGNs do usuário
  stockfish/                  binário do engine (ignorado no git)
```

## Contato com o usuário

- Usuário: Rakerls, ~550 de rating em bullet 1+0.
- Problema recorrente: cavalo adversário entra e dá garfo rei + torre;
  quer parar isso principalmente na abertura.
- Idioma da interface: português do Brasil.
- Estilo: Chess.com escuro, verde, cards, tabuleiro.

## MVP Web (em construção)

### Decisões
- Acesso: **senha universal** + **usuário oficial do Chess.com**.
- Sem custo de análise no servidor: análise deve rodar no navegador (Stockfish WASM).
- Dados: IndexedDB no navegador (por dispositivo), com export/import depois.
- Hospedagem alvo: estática (Cloudflare Pages/Netlify/GitHub Pages).

### Feito (W0-W5 MVP inicial)
- `app/web/js/web.js`: sessão web (senha universal + username Chess.com), flag de modo web.
- `app/web/js/web-repo.js`: IndexedDB (profile/settings/games/events/drills).
- `app/web/js/web-pgn.js`: parser PGN no navegador.
- `app/web/js/web-analyzer.js`: análise no navegador com Stockfish.js (CDN) + classificação básica (garfo rei+torre, peça pendurada, perda de centipawns).
- `app/web/js/api.js`: adaptador modo web (fallback quando não há backend local).
- `app/web/js/app.js`: login web (senha + usuário), fallback automático para modo web, importação PGN com análise automática.
- GitHub Pages workflow (`.github/workflows/pages.yml`) publicando `app/web`.
- Senha padrão no código (trocar antes de publicar): `rakerls2026` em `app/web/js/web.js`.

### Falta (refino)
- W4 real: sync Chess.com no navegador (CORS/proxy).
- Melhorar força/velocidade do engine (Stockfish WASM mais forte) e UX de progresso.
- Polir detecção de motivos (mais paridade com backend Python).
- Proteção por senha no nível da hospedagem (além do gate no app).
- Testes mobile/reais com PGNs grandes.
