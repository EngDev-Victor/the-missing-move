# THE MISSING MOVE

Treinador local de bullet para Chess.com, feito para o jogador **Rakerls**.
Sincroniza as partidas públicas, analisa com Stockfish, explica os erros e
transforma os erros em exercícios de repetição espaçada.

> **Estado:** backend pronto; frontend em construção. Leia
> [`CONTINUAR-AQUI.md`](CONTINUAR-AQUI.md) para o handoff completo.

## Rodar (Windows)

```bat
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
rem coloque o Stockfish em data\stockfish\stockfish.exe
.venv\Scripts\python -m app.server.main
```

Depois abra `http://127.0.0.1:8765`.

## O que já funciona

- Banco SQLite local (`data/app.db`)
- Sincronização com a API pública do Chess.com
- Importação manual de PGN
- Análise em segundo plano com Stockfish
- Classificação de erros e detecção de garfo de cavalo (rei + torre)
- Aulas geradas a partir dos fatos da posição
- API para Início, Melhorias, Revisão, Aberturas, Treino e Configurações
- Exportação do relatório HTML antigo

## O que falta

- Interface web em `app/web/`
- `ABRIR.bat`
- Teste em Windows real
- Validação com dados reais

## Privacidade

Nada sai do seu PC além das requisições públicas ao Chess.com. Não há senha,
conta própria, servidor ou custo mensal.
