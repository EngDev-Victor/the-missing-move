# THE MISSING MOVE — estado do projeto (handoff)

> Atualizado em 2026-12-10. Este arquivo existe para você (ou outro agente)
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

### O que FALTA (próximo agente)
1. **Frontend** em `app/web/` (ainda não existe):
   - `index.html` + `app.js` + `styles.css` (sem Node, HTML/CSS/JS puro).
   - Telas: conectar, Início, Melhorias (padrões + aulas + Aberturas),
     Revisão (tabuleiro + gráfico + saltar erros), Treino (repetição
     espaçada), Configurações.
   - Tabuleiro: pode usar `<chess-board>` via CDN ou desenhar com CSS;
     precisa mostrar FEN, setas do lance jogado/melhor e clique para treinar.
2. **`ABRIR.bat`** — criar venv, instalar dependências, baixar Stockfish se
   faltar, subir `python -m app.server.main` e abrir o navegador.
3. **Atualizar `LEIA-ME.txt`** para o app novo (hoje ele descreve o relatório).
4. **Testar de verdade em Windows** (aqui o shell está bloqueado).
5. **Validar a API** com dados reais do Chess.com.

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
  server/                     backend do app (novo)
  cli.py                      CLI antiga + selftests
  web/                        FRONTEND A CRIAR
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
