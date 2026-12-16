#!/usr/bin/env python3
"""graphify — memória generativa do agente em grafo.

Memória = grafo de entidades (nós) + relações tipadas (arestas) + episódios.
A leitura não despeja notas cruas: ela *gera* um briefing compacto a partir do
subgrafo relevante (sementes por relevância/recência/centralidade, expansão por
hops, poda por orçamento de caracteres).

Uso:
    graphify.py init
    graphify.py remember "texto" --about orb,topbar --type decision --source fix-orb
    graphify.py add-node "Orb" --type component --summary "overlay full-screen"
    graphify.py add-edge "Orb" "quebra-em" "topbar"
    graphify.py recall "botão orb não abre" --hops 2 --k 10
    graphify.py brief --budget 1200
    graphify.py stats
    graphify.py decay --half-life 45
    graphify.py consolidate
    graphify.py merge "Orb" "orbe"
    graphify.py export --format mermaid
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_HOME = Path(os.environ.get("GRAPHIFY_HOME", "~/.openhands/graphify")).expanduser()
DECAY_HALF_LIFE_DAYS = 45.0
STOPWORDS = {
    "a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em", "no", "na",
    "nos", "nas", "um", "uma", "para", "por", "com", "que", "se", "ao", "the",
    "and", "of", "to", "in", "is", "it", "on", "for", "with", "this", "that",
}


# ── infra ──────────────────────────────────────────────────────────────────

def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", text.strip().lower())


def terms(text: str) -> list[str]:
    out = []
    for tok in re.findall(r"[a-z0-9_./:-]{3,}", normalize(text)):
        if tok not in STOPWORDS and tok not in out:
            out.append(tok)
    return out


def db_path(args) -> Path:
    if getattr(args, "db", None):
        return Path(args.db).expanduser()
    return DEFAULT_HOME / "memory.db"


def scope_of(args) -> str:
    if getattr(args, "scope", None):
        return args.scope
    env = os.environ.get("GRAPHIFY_SCOPE")
    if env:
        return env
    return Path.cwd().name or "global"


def connect(args) -> sqlite3.Connection:
    path = db_path(args)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'concept',
  summary TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  weight REAL NOT NULL DEFAULT 1.0,
  uses INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT,
  UNIQUE (scope, key)
);
CREATE TABLE IF NOT EXISTS edges (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  src INTEGER NOT NULL,
  rel TEXT NOT NULL,
  dst INTEGER NOT NULL,
  weight REAL NOT NULL DEFAULT 1.0,
  evidence TEXT NOT NULL DEFAULT '',
  uses INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (scope, src, rel, dst)
);
CREATE TABLE IF NOT EXISTS episodes (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  node_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nodes_scope ON nodes(scope);
CREATE INDEX IF NOT EXISTS idx_edges_scope ON edges(scope);
CREATE INDEX IF NOT EXISTS idx_episodes_scope ON episodes(scope);
"""


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()


def is_label(text: str) -> bool:
    """Aceita só rótulos que parecem identificadores, não frases."""
    text = (text or "").strip()
    if not 2 <= len(text) <= 48:
        return False
    if "://" in text or "<" in text or ">" in text or "..." in text or "…" in text:
        return False
    return not re.search(r"[,;!?(){}\[\]\"']", text)


def upsert_node(conn, scope, label, ntype="concept", summary="", tags="", weight=1.0):
    key = normalize(label)
    row = conn.execute("SELECT * FROM nodes WHERE scope=? AND key=?", (scope, key)).fetchone()
    ts = now()
    if row:
        new_summary = summary or row["summary"]
        new_tags = ",".join(sorted({t for t in (row["tags"] + "," + tags).split(",") if t}))
        conn.execute(
            "UPDATE nodes SET label=?, type=?, summary=?, tags=?, weight=?, updated_at=? WHERE id=?",
            (label.strip(), ntype or row["type"], new_summary, new_tags,
             max(row["weight"], weight), ts, row["id"]),
        )
        return row["id"]
    cur = conn.execute(
        "INSERT INTO nodes (scope,key,label,type,summary,tags,weight,created_at,updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (scope, key, label.strip(), ntype, summary, tags, weight, ts, ts),
    )
    return cur.lastrowid


def node_id(conn, scope, label):
    row = conn.execute("SELECT id FROM nodes WHERE scope=? AND key=?", (scope, normalize(label))).fetchone()
    return row["id"] if row else None


def upsert_edge(conn, scope, src, rel, dst, weight=1.0, evidence=""):
    a, b = node_id(conn, scope, src), node_id(conn, scope, dst)
    if not a or not b:
        return None
    ts = now()
    row = conn.execute(
        "SELECT * FROM edges WHERE scope=? AND src=? AND rel=? AND dst=?", (scope, a, rel, b)
    ).fetchone()
    if row:
        conn.execute(
            "UPDATE edges SET weight=?, evidence=?, updated_at=? WHERE id=?",
            (max(row["weight"], weight), evidence or row["evidence"], ts, row["id"]),
        )
        return row["id"]
    cur = conn.execute(
        "INSERT INTO edges (scope,src,rel,dst,weight,evidence,created_at,updated_at)"
        " VALUES (?,?,?,?,?,?,?,?)",
        (scope, a, rel, b, weight, evidence, ts, ts),
    )
    return cur.lastrowid


# ── scoring ────────────────────────────────────────────────────────────────

def age_days(ts: str | None) -> float:
    if not ts:
        return 0.0
    try:
        dt = datetime.fromisoformat(ts)
    except ValueError:
        return 0.0
    return max(0.0, (datetime.now(timezone.utc) - dt).total_seconds() / 86400)


def recency(ts: str | None, half_life: float = DECAY_HALF_LIFE_DAYS) -> float:
    return 0.5 ** (age_days(ts) / half_life)


def text_score(node, qterms) -> float:
    label = normalize(node["label"])
    hay = normalize(" ".join([node["label"], node["summary"], node["tags"]]))
    score = 0.0
    for t in qterms:
        if t in label:
            score += 3.0
        elif t in hay:
            score += 1.5
        elif len(t) > 4 and t[:5] in hay:
            score += 0.5
    return score


def rank(conn, scope, query, hops=2, k=10, half_life=DECAY_HALF_LIFE_DAYS):
    nodes = conn.execute("SELECT * FROM nodes WHERE scope=?", (scope,)).fetchall()
    if not nodes:
        return []
    by_id = {n["id"]: n for n in nodes}
    edges = conn.execute("SELECT * FROM edges WHERE scope=?", (scope,)).fetchall()
    adj: dict[int, list] = {}
    for e in edges:
        adj.setdefault(e["src"], []).append((e["dst"], e["rel"], e["weight"]))
        adj.setdefault(e["dst"], []).append((e["src"], e["rel"], e["weight"]))

    qterms = terms(query)
    scores: dict[int, float] = {}
    for n in nodes:
        base = text_score(n, qterms) * max(n["weight"], 0.05) * (
            0.6 + 0.4 * recency(n["last_used_at"] or n["updated_at"], half_life)
        )
        if base > 0:
            scores[n["id"]] = base
    if not scores and not qterms:
        for n in nodes:
            scores[n["id"]] = max(n["weight"], 0.05) * (0.6 + 0.4 * recency(n["updated_at"], half_life))

    frontier = dict(scores)
    for hop in range(1, hops + 1):
        nxt: dict[int, float] = {}
        for nid, s in frontier.items():
            for other, _rel, w in adj.get(nid, []):
                gain = s * 0.55 * w / hop
                if gain > nxt.get(other, 0):
                    nxt[other] = gain
        for nid, s in nxt.items():
            scores[nid] = max(scores.get(nid, 0), s)
        frontier = nxt

    ordered = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)[:k]
    return [(by_id[nid], s) for nid, s in ordered if nid in by_id]


def render_brief(conn, scope, picked, query="", budget=1400):
    """Monta o briefing com orçamento por seção: entidades ~55%, resto para episódios/relações."""
    if not picked:
        return ""
    ids = {n["id"] for n, _ in picked}
    label_of = {n["id"]: n["label"] for n, _ in picked}
    head = "# Memória (graphify)" + (f' — consulta: "{query}"' if query else "")

    ent_lines = []
    for node, score in picked:
        line = f"- **{node['label']}** ({node['type']})"
        if (node["summary"] or "").strip():
            line += f": {node['summary'].strip()}"
        if node["tags"]:
            line += f' [{node["tags"]}]'
        if query and score < 1.5:
            line += f"  · relevância {score:.1f}"
        ent_lines.append(line)

    wanted = [normalize(l) for l in label_of.values()]
    ep_lines = []
    for ep in conn.execute("SELECT * FROM episodes WHERE scope=? ORDER BY id DESC LIMIT 80", (scope,)).fetchall():
        if any(w in normalize(ep["text"]) for w in wanted):
            ep_lines.append(f"- {(ep['created_at'] or '')[:10]} · {ep['text'].strip()[:220]}")
        if len(ep_lines) >= 6:
            break

    rel_lines = []
    for e in conn.execute("SELECT * FROM edges WHERE scope=?", (scope,)).fetchall():
        if e["src"] in ids and e["dst"] in ids:
            rel_lines.append(f"- {label_of[e['src']]} —{e['rel']}→ {label_of[e['dst']]}")

    out, used = [head, ""], len(head) + 1
    ent_cap = max(240, int(budget * 0.55))
    out += ["## Entidades"]
    used += len("## Entidades") + 1
    for line in ent_lines:
        if used + len(line) + 1 > ent_cap and len(out) > 3:
            break
        out.append(line)
        used += len(line) + 1

    for title, block in (("## Episódios recentes", ep_lines), ("## Relações", rel_lines)):
        if not block or used + len(title) + 8 > budget:
            continue
        out += ["", title]
        used += len(title) + 2
        for line in block:
            if used + len(line) + 1 > budget:
                break
            out.append(line)
            used += len(line) + 1
    return "\n".join(out)


def mark_used(conn, picked):
    ts = now()
    for node, _ in picked:
        conn.execute(
            "UPDATE nodes SET uses=uses+1, last_used_at=?, weight=weight+0.05 WHERE id=?",
            (ts, node["id"]),
        )
    conn.commit()


# ── comandos ───────────────────────────────────────────────────────────────

def cmd_init(args):
    conn = connect(args)
    ensure_schema(conn)
    print(f"graphify pronto em {db_path(args)} (scope={scope_of(args)})")
    return 0


def cmd_add_node(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    nid = upsert_node(conn, scope, args.label, args.type, args.summary, args.tags or "", args.weight)
    conn.commit()
    print(f"nó {nid}: {args.label} ({args.type}) em scope={scope}")
    return 0


def cmd_add_edge(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    for label in (args.src, args.dst):
        if node_id(conn, scope, label) is None:
            upsert_node(conn, scope, label, "concept")
    eid = upsert_edge(conn, scope, args.src, args.rel, args.dst, args.weight, args.evidence or "")
    conn.commit()
    if eid is None:
        print("falhou: nós inexistentes", file=sys.stderr)
        return 1
    print(f"aresta {eid}: {args.src} —{args.rel}→ {args.dst}")
    return 0


def cmd_remember(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    text = args.text.strip()
    if not text:
        print("texto vazio", file=sys.stderr)
        return 1

    about = [a.strip() for a in (args.about or "").split(",") if a.strip()]
    ids = []
    for label in about:
        existing = node_id(conn, scope, label)
        ids.append(existing if existing else upsert_node(conn, scope, label, args.type or "concept"))
    primary = ids[0] if ids else upsert_node(
        conn, scope, (text[:48] + "…") if len(text) > 48 else text, "episode"
    )
    for other in ids[1:]:
        conn.execute(
            "INSERT OR IGNORE INTO edges (scope,src,rel,dst,weight,evidence,created_at,updated_at)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (scope, primary, "relacionado-a", other, 0.8, text[:160], now(), now()),
        )
    conn.execute(
        "INSERT INTO episodes (scope,text,source,node_id,created_at) VALUES (?,?,?,?,?)",
        (scope, text, args.source or "", primary, now()),
    )
    row = conn.execute("SELECT summary FROM nodes WHERE id=?", (primary,)).fetchone()
    if not row["summary"]:
        conn.execute("UPDATE nodes SET summary=? WHERE id=?", (text[:200], primary))
    conn.commit()
    print(f"memória gravada em scope={scope} (nós: {', '.join(about) or 'episódio'})")
    return 0


def cmd_recall(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    picked = rank(conn, scope, args.query, args.hops, args.k, args.half_life)
    if args.json:
        print(json.dumps(
            [{"id": n["id"], "label": n["label"], "type": n["type"], "summary": n["summary"],
              "tags": n["tags"], "score": round(s, 3)} for n, s in picked],
            ensure_ascii=False, indent=2,
        ))
    else:
        print(render_brief(conn, scope, picked, args.query, args.budget) or "(memória vazia para esta consulta)")
    mark_used(conn, picked)
    return 0


def cmd_brief(args):
    return cmd_recall(args)


def cmd_stats(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    nodes = conn.execute("SELECT COUNT(*) c FROM nodes WHERE scope=?", (scope,)).fetchone()["c"]
    edges = conn.execute("SELECT COUNT(*) c FROM edges WHERE scope=?", (scope,)).fetchone()["c"]
    eps = conn.execute("SELECT COUNT(*) c FROM episodes WHERE scope=?", (scope,)).fetchone()["c"]
    by_type = conn.execute(
        "SELECT type, COUNT(*) c FROM nodes WHERE scope=? GROUP BY type ORDER BY c DESC", (scope,)
    ).fetchall()
    top = conn.execute(
        "SELECT label, uses FROM nodes WHERE scope=? ORDER BY uses DESC, weight DESC LIMIT 5", (scope,)
    ).fetchall()
    print(f"scope={scope}  nós={nodes}  arestas={edges}  episódios={eps}")
    if by_type:
        print("tipos: " + ", ".join(f"{r['type']}={r['c']}" for r in by_type))
    if top:
        print("mais usados: " + ", ".join(f"{r['label']}({r['uses']})" for r in top))
    return 0


def cmd_decay(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    for n in conn.execute("SELECT id, weight, COALESCE(last_used_at, updated_at) ts FROM nodes WHERE scope=?",
                          (scope,)).fetchall():
        conn.execute("UPDATE nodes SET weight=? WHERE id=?",
                     (n["weight"] * recency(n["ts"], args.half_life), n["id"]))
    for e in conn.execute("SELECT id, weight, updated_at ts FROM edges WHERE scope=?", (scope,)).fetchall():
        conn.execute("UPDATE edges SET weight=? WHERE id=?",
                     (e["weight"] * recency(e["ts"], args.half_life), e["id"]))
    conn.execute("DELETE FROM edges WHERE scope=? AND weight < 0.05", (scope,))
    conn.execute(
        "DELETE FROM nodes WHERE scope=? AND weight < 0.05"
        " AND id NOT IN (SELECT src FROM edges) AND id NOT IN (SELECT dst FROM edges)",
        (scope,),
    )
    conn.commit()
    print(f"decay aplicado (meia-vida {args.half_life}d) em scope={scope}")
    return 0


def cmd_consolidate(args):
    import difflib
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    rows = conn.execute("SELECT id, label FROM nodes WHERE scope=?", (scope,)).fetchall()
    found = []
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            ratio = difflib.SequenceMatcher(None, normalize(a["label"]), normalize(b["label"])).ratio()
            if ratio >= args.threshold:
                found.append((round(ratio, 2), a["label"], b["label"]))
    if not found:
        print("nada para consolidar")
        return 0
    for ratio, a, b in sorted(found, reverse=True):
        print(f"{ratio}  {a!r} ~ {b!r}   →  graphify.py merge {a!r} {b!r}")
    return 0


def cmd_merge(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    src, dst = node_id(conn, scope, args.source), node_id(conn, scope, args.target)
    if not src or not dst:
        print("nó inexistente", file=sys.stderr)
        return 1
    if src == dst:
        print("mesmo nó", file=sys.stderr)
        return 1
    label_of = {r["id"]: r["label"] for r in conn.execute("SELECT id, label FROM nodes WHERE scope=?", (scope,))}
    for e in conn.execute("SELECT * FROM edges WHERE scope=? AND (src=? OR dst=?)", (scope, src, src)).fetchall():
        new_src = dst if e["src"] == src else e["src"]
        new_dst = dst if e["dst"] == src else e["dst"]
        conn.execute("DELETE FROM edges WHERE id=?", (e["id"],))
        if new_src == new_dst:
            continue
        upsert_edge(conn, scope, label_of[new_src], e["rel"], label_of[new_dst], e["weight"], e["evidence"])
    src_weight = conn.execute("SELECT weight FROM nodes WHERE id=?", (src,)).fetchone()["weight"]
    conn.execute("UPDATE nodes SET weight = weight + ? WHERE id=?", (src_weight, dst))
    conn.execute("UPDATE episodes SET node_id=? WHERE node_id=?", (dst, src))
    conn.execute("DELETE FROM nodes WHERE id=?", (src,))
    conn.commit()
    print(f"merge: {args.source} → {args.target}")
    return 0


def cmd_forget(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    nid = node_id(conn, scope, args.label)
    if not nid:
        print("nó inexistente", file=sys.stderr)
        return 1
    conn.execute("DELETE FROM edges WHERE scope=? AND (src=? OR dst=?)", (scope, nid, nid))
    conn.execute("DELETE FROM episodes WHERE node_id=?", (nid,))
    conn.execute("DELETE FROM nodes WHERE id=?", (nid,))
    conn.commit()
    print(f"esquecido: {args.label}")
    return 0


def cmd_export(args):
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    nodes = conn.execute("SELECT * FROM nodes WHERE scope=? ORDER BY weight DESC", (scope,)).fetchall()
    edges = conn.execute("SELECT * FROM edges WHERE scope=?", (scope,)).fetchall()
    label = {n["id"]: n["label"] for n in nodes}
    if args.format == "json":
        print(json.dumps({
            "scope": scope,
            "nodes": [dict(n) for n in nodes],
            "edges": [{**dict(e), "src_label": label.get(e["src"]), "dst_label": label.get(e["dst"])}
                      for e in edges],
        }, ensure_ascii=False, indent=2))
    elif args.format == "dot":
        print("digraph graphify {")
        for n in nodes:
            print(f'  n{n["id"]} [label="{n["label"]}\\n({n["type"]})"];')
        for e in edges:
            print(f'  n{e["src"]} -> n{e["dst"]} [label="{e["rel"]}"];')
        print("}")
    else:
        print("graph LR")
        for n in nodes:
            print(f'  n{n["id"]}["{n["label"].replace(chr(34), chr(39))}<br/><small>{n["type"]}</small>"]')
        for e in edges:
            print(f'  n{e["src"]} -->|{e["rel"]}| n{e["dst"]}')
    return 0



def cmd_ingest(args):
    """Importa bullets de um markdown (ex.: MEMORY.md) como episódios ligados a entidades."""
    conn = connect(args)
    ensure_schema(conn)
    scope = scope_of(args)
    path = Path(args.path).expanduser()
    if not path.is_file():
        print(f"arquivo inexistente: {path}", file=sys.stderr)
        return 1
    count = 0
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line.startswith(("-", "*")) or len(line) < 12:
            continue
        text = line.lstrip("-* ").strip()
        labels = []
        for pattern in (r"\*\*([^*]{2,40})\*\*", r"`([^`]{2,60})`"):
            for found in re.findall(pattern, text):
                if is_label(found) and found not in labels:
                    labels.append(found.strip())
        labels = labels[:4]
        ids = []
        for label in labels:
            existing = node_id(conn, scope, label)
            ids.append(existing if existing else upsert_node(conn, scope, label, "concept"))
        primary = ids[0] if ids else None
        conn.execute(
            "INSERT INTO episodes (scope,text,source,node_id,created_at) VALUES (?,?,?,?,?)",
            (scope, text, args.source or path.name, primary, now()),
        )
        for other in ids[1:]:
            if primary:
                conn.execute(
                    "INSERT OR IGNORE INTO edges (scope,src,rel,dst,weight,evidence,created_at,updated_at)"
                    " VALUES (?,?,?,?,?,?,?,?)",
                    (scope, primary, "relacionado-a", other, 0.6, text[:120], now(), now()),
                )
        count += 1
    conn.commit()
    print(f"ingeridos {count} bullets de {path.name} em scope={scope}")
    return 0


def build_parser():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--db", help="caminho do banco (default: $GRAPHIFY_HOME/memory.db)")
    common.add_argument("--scope", help="escopo (default: nome do diretório atual)")

    p = argparse.ArgumentParser(prog="graphify", description="memória generativa do agente em grafo")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init", parents=[common], help="cria o banco").set_defaults(func=cmd_init)

    n = sub.add_parser("add-node", parents=[common], help="cria/atualiza entidade")
    n.add_argument("label")
    n.add_argument("--type", default="concept")
    n.add_argument("--summary", default="")
    n.add_argument("--tags", default="")
    n.add_argument("--weight", type=float, default=1.0)
    n.set_defaults(func=cmd_add_node)

    e = sub.add_parser("add-edge", parents=[common], help="liga duas entidades")
    e.add_argument("src")
    e.add_argument("rel")
    e.add_argument("dst")
    e.add_argument("--weight", type=float, default=1.0)
    e.add_argument("--evidence", default="")
    e.set_defaults(func=cmd_add_edge)

    r = sub.add_parser("remember", parents=[common], help="grava um episódio ligado a entidades")
    r.add_argument("text")
    r.add_argument("--about", default="", help="labels separados por vírgula")
    r.add_argument("--type", default="")
    r.add_argument("--source", default="")
    r.set_defaults(func=cmd_remember)

    q = sub.add_parser("recall", parents=[common], help="gera briefing do subgrafo relevante")
    q.add_argument("query", nargs="?", default="")
    q.add_argument("--hops", type=int, default=2)
    q.add_argument("--k", type=int, default=10)
    q.add_argument("--budget", type=int, default=1400)
    q.add_argument("--half-life", type=float, default=DECAY_HALF_LIFE_DAYS)
    q.add_argument("--json", action="store_true")
    q.set_defaults(func=cmd_recall)

    b = sub.add_parser("brief", parents=[common], help="briefing sem consulta (panorama)")
    b.add_argument("query", nargs="?", default="")
    b.add_argument("--hops", type=int, default=2)
    b.add_argument("--k", type=int, default=10)
    b.add_argument("--budget", type=int, default=1400)
    b.add_argument("--half-life", type=float, default=DECAY_HALF_LIFE_DAYS)
    b.add_argument("--json", action="store_true")
    b.set_defaults(func=cmd_brief)

    sub.add_parser("stats", parents=[common], help="contagens do escopo").set_defaults(func=cmd_stats)

    d = sub.add_parser("decay", parents=[common], help="esfria memória não usada")
    d.add_argument("--half-life", type=float, default=DECAY_HALF_LIFE_DAYS)
    d.set_defaults(func=cmd_decay)

    c = sub.add_parser("consolidate", parents=[common], help="sugere fusões de duplicados")
    c.add_argument("--threshold", type=float, default=0.86)
    c.set_defaults(func=cmd_consolidate)

    m = sub.add_parser("merge", parents=[common], help="funde dois nós")
    m.add_argument("source")
    m.add_argument("target")
    m.set_defaults(func=cmd_merge)

    f = sub.add_parser("forget", parents=[common], help="remove um nó e suas arestas")
    f.add_argument("label")
    f.set_defaults(func=cmd_forget)

    i = sub.add_parser("ingest", parents=[common], help="importa bullets de markdown como memórias")
    i.add_argument("path")
    i.add_argument("--source", default="")
    i.set_defaults(func=cmd_ingest)

    x = sub.add_parser("export", parents=[common], help="exporta o grafo")
    x.add_argument("--format", choices=["mermaid", "dot", "json"], default="mermaid")
    x.set_defaults(func=cmd_export)

    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
