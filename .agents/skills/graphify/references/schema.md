# graphify — schema e algoritmo

## Armazenamento

SQLite em `$GRAPHIFY_HOME/memory.db` (padrão `~/.openhands/graphify/memory.db`).
Tudo é particionado por `scope` (nome do projeto), então um mesmo banco serve
para vários repositórios sem misturar contexto.

### `nodes` — entidades

| coluna | papel |
| --- | --- |
| `scope` | projeto |
| `key` | label normalizado (sem acento, minúsculo) — chave única por escopo |
| `label` | rótulo legível |
| `type` | `component`, `decision`, `bug`, `pitfall`, `person`, `concept`, `episode`… |
| `summary` | 1–2 frases |
| `tags` | lista separada por vírgula |
| `weight` | força da memória (cresce no uso, cai no decay) |
| `uses`, `last_used_at` | reforço por recuperação |

### `edges` — relações

`src`, `rel`, `dst`, `weight`, `evidence` (trecho que justifica a ligação).
Relações úteis: `quebra-em`, `aberto-por`, `depende-de`, `corrige`, `substitui`,
`publica-em`, `relacionado-a`.

### `episodes` — histórico

Texto datado, `source` (sessão/arquivo) e `node_id` do nó principal. É a
memória episódica: o "quando" e o "porquê" que o grafo sozinho não guarda.

## Ranking (`recall`)

```
score(nó) = texto(nó, consulta) × peso(nó) × (0,6 + 0,4 × recência(nó))
recência(t) = 0,5 ^ (idade_em_dias(t) / meia_vida)
expansão: score(vizinho) = máx(score(vizinho), score(nó) × 0,55 × peso(aresta) / hop)
```

- `texto`: +3,0 se o termo está no label, +1,5 no resumo/tags, +0,5 por prefixo.
- `--hops 2` é o padrão: alcança contexto adjacente sem explodir o briefing.
- `--k` corta os nós; `--budget` corta caracteres (o corte é explícito na saída).
- Todo nó retornado recebe `uses += 1`, `last_used_at = agora`, `weight += 0,05`.

## Decaimento (`decay`)

`peso *= 0,5 ^ (dias_desde_o_uso / meia_vida)`. Arestas com peso < 0,05 são
removidas; nós órfãos abaixo do mesmo limiar também. Memória não usada
desaparece — o que é usado fica mais forte.

## Briefing (formato injetado no prompt)

```markdown
# Memória (graphify) — consulta: "..."

## Entidades
- **Orb** (component): overlay full-screen [ui,overlay]
- **Topbar** (component): barra superior

## Episódios recentes
- 2026-12-16 · o botão não abria porque ...

## Relações
- Orb —aberto-por→ Topbar
```

Orçamento: entidades consomem até ~55% do `--budget`, o resto vai para episódios e relações. Seções vazias são omitidas. O bloco é autocontido: dá para colar direto no
system prompt sem explicação adicional.
