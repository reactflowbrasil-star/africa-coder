---
name: graphify
description: Memória generativa do agente em grafo. Use para lembrar e recuperar decisões, arquitetura, armadilhas e histórico de um projeto entre sessões (remember/recall/brief), consolidar duplicados, importar MEMORY.md e montar um briefing compacto para injetar no prompt.
triggers:
  - /graphify
  - /memoria
---

# graphify — memória generativa em grafo

Memória não é uma pilha de notas: é um **grafo** de entidades ligadas por
relações tipadas, com episódios datados. A leitura **gera** um briefing do
subgrafo relevante (sementes por relevância + recência, expansão por hops,
poda por orçamento) em vez de despejar texto cru no contexto.

```
entidade ──relação──▶ entidade          (nós + arestas, por escopo de projeto)
     └── episódio: "o que aconteceu, quando, com qual evidência"
```

## Quando usar

Use `recall` **antes** de mexer em algo que já foi decidido, e `remember`
**depois** de aprender algo caro:

| Gravar | Não gravar |
| --- | --- |
| decisão e o motivo ("por que X e não Y") | fatos triviais (listar diretórios) |
| armadilha/root cause de bug | segredos, tokens, senhas |
| comando/ambiente que economiza tempo | o que já está óbvio no código |
| preferência do usuário e convenções | transcrição longa de conversa |
| estado de deploy/infra e URLs | opinião sem evidência |

## Fluxo de trabalho

```bash
G="python3 .agents/skills/graphify/scripts/graphify.py"   # ou o caminho global

# 1. início da tarefa — traga só o que importa
$G recall "botão orb não abre no mobile" --hops 2 --k 8 --budget 1200

# 2. fim da tarefa — destile o aprendizado em 1–3 memórias atômicas
$G remember "tb-right com overflow hidden recortava o botão; delegação por data-orb-open resolve" \
   --about "Orb,Topbar" --type decision --source fix-orb
$G add-edge "Orb" "aberto-por" "Topbar" --evidence "btnOpenOrb"

# 3. manutenção ocasional
$G consolidate            # sugere fusões de nós quase iguais
$G decay --half-life 45   # esfria o que não é usado
$G export --format mermaid
```

## Comandos

| Comando | Para quê |
| --- | --- |
| `init` | cria o banco (`$GRAPHIFY_HOME/memory.db`) |
| `add-node LABEL --type --summary --tags` | cria/atualiza entidade |
| `add-edge SRC REL DST [--evidence]` | liga entidades |
| `remember TEXTO --about A,B [--type] [--source]` | grava episódio ligado a entidades |
| `recall CONSULTA [--hops] [--k] [--budget] [--json]` | briefing gerado do subgrafo |
| `brief [CONSULTA]` | panorama quando não há pergunta específica |
| `stats` | contagens do escopo |
| `decay --half-life DIAS` | esfria e poda memória não usada |
| `consolidate [--threshold]` | sugere fusões de duplicados |
| `merge ORIGEM DESTINO` | funde dois nós preservando arestas |
| `forget LABEL` | remove nó, arestas e episódios |
| `ingest ARQUIVO.md` | importa bullets (ex.: `MEMORY.md`) como episódios |
| `export --format mermaid\|dot\|json` | visualiza/exporta o grafo |

## Regras de operação

1. **Escopo por projeto.** `--scope` (ou `GRAPHIFY_SCOPE`) isola memórias;
   o padrão é o nome do diretório atual.
2. **Orçamento.** Injete o briefing com `--budget 800..1400` caracteres. Se
   não couber, reduza `--k` antes de aumentar o orçamento.
3. **Uma memória, um fato.** Prefira 3 memórias atômicas a 1 parágrafo.
4. **Sempre com evidência.** Cite arquivo, comando ou sintoma em `--evidence`.
5. **Reuso reforça.** Cada `recall` aumenta o peso do que foi usado; o que
   nunca volta esfria no `decay` e sai do grafo.
6. **Não duplique o `MEMORY.md`.** O grafo guarda o histórico e as ligações;
   o `MEMORY.md` continua sendo o índice curto e curado.

## Integração com o índice do projeto

`MEMORY.md` (curado, curto) é a porta de entrada; o grafo é a profundidade.
No fim de uma tarefa relevante:

```bash
$G remember "<aprendizado durável>" --about "<entidades>" --source "<sessão>"
# e, se for durável e curto, uma linha no MEMORY.md
```

## Detalhes

Schema, fórmula de ranking, decaimento e formato do briefing estão em
`references/schema.md`.
