"""Export the whole build as one graph for the explorer page (dipa/static/graph.html).

    python -m dipa.graph                      # <DIP_DATA_DIR>/graph/{index.html,graph.json}
    python -m dipa.graph --out some/dir       # elsewhere
    python -m dipa.graph --single             # one self-contained file: data and d3 inlined, works offline

Nodes: themes, questions, arguments, holders and source documents. Links: the tree (argument ->
question -> theme), who holds each argument, which documents it came from, and the typed relations
from stage 8 (SHARED_WITH and CONTRADICTS are stored both ways; each pair is kept once).
Read-only: the database is opened with mode=ro. The API serves the same page live at /graph
(data at /graph.json), and skinny-dip proxies both.
"""
import argparse
import json
import re
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

from . import config

PAGE = Path(__file__).parent / "static" / "graph.html"
D3 = Path(__file__).parent / "static" / "d3.v7.9.0.min.js"   # the CDN build the page names, for --single
SYMMETRIC = {"SHARED_WITH", "CONTRADICTS"}
UNPLACED = "unplaced"


def export(db_path: Path) -> dict:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    nodes, links = [], []

    holders = {r["id"]: r for r in conn.execute("SELECT id, slug, name, type, description FROM holders")}
    items = {r["id"]: r for r in conn.execute(
        "SELECT id, coalesce(display_title, title) title, coalesce(display_author, author) author, "
        "coalesce(display_source, source) url, summary FROM items")}

    rows = conn.execute("SELECT id, kind, parent_id, holder_id, kind_of_view, title, summary, abstraction, origin "
                        "FROM nodes ORDER BY level DESC, id").fetchall()
    ids = {r["id"] for r in rows}
    unplaced = [r for r in rows if r["kind"] == "argument" and r["parent_id"] not in ids]

    for r in rows:
        n = {"id": r["id"], "k": r["kind"][0], "t": r["title"] or "", "s": r["summary"] or ""}
        if r["kind"] == "argument":
            n |= {"v": r["kind_of_view"], "ab": r["abstraction"]}
            if r["holder_id"] in holders:
                n["h"] = f"h:{holders[r['holder_id']]['slug']}"
            parent = r["parent_id"] if r["parent_id"] in ids else UNPLACED
            links.append([r["id"], parent, "IN", 1])
        elif r["parent_id"] in ids:
            links.append([r["id"], r["parent_id"], "IN", 1])
        n["p"] = r["parent_id"] if r["parent_id"] in ids else (UNPLACED if r["kind"] == "argument" else None)
        nodes.append(n)

    if unplaced:
        nodes.append({"id": UNPLACED, "k": "q", "t": "Not placed under a question yet",
                      "s": f"{len(unplaced)} arguments that stage 7 left outside every question.", "p": None})

    used_holders = {r["holder_id"] for r in rows if r["holder_id"] in holders}
    for hid in sorted(used_holders):
        h = holders[hid]
        nodes.append({"id": f"h:{h['slug']}", "k": "h", "t": h["name"], "s": h["description"] or "",
                      "ht": h["type"]})
    for r in rows:
        if r["kind"] == "argument" and r["holder_id"] in holders:
            links.append([r["id"], f"h:{holders[r['holder_id']]['slug']}", "HELD_BY", 1])

    docs = {}
    for r in conn.execute("SELECT DISTINCT am.argument_id a, m.item_id i FROM argument_mentions am "
                          "JOIN mentions m ON m.id = am.mention_id"):
        if r["a"] in ids and r["i"] in items:
            docs.setdefault(r["i"], set()).add(r["a"])
            links.append([r["a"], f"d:{r['i']}", "FROM", 1])
    for iid in sorted(docs):
        it = items[iid]
        nodes.append({"id": f"d:{iid}", "k": "d", "t": it["title"] or f"Document {iid}", "s": it["summary"] or "",
                      "au": it["author"] or "", "url": it["url"] or ""})

    parent_of = {r["id"]: r["parent_id"] for r in rows}
    for r in conn.execute("SELECT child_id, parent_id FROM also_in WHERE method!='rejected' ORDER BY child_id, parent_id"):
        if r["child_id"] in ids and r["parent_id"] in ids and parent_of[r["child_id"]] != r["parent_id"]:
            links.append([r["child_id"], r["parent_id"], "ALSO", 1])  # also bears on / also belongs to

    seen = set()
    for r in conn.execute("SELECT src, dst, type, weight FROM edges ORDER BY type, src, dst"):
        if r["src"] not in ids or r["dst"] not in ids:
            continue
        key = (r["type"], *sorted((r["src"], r["dst"]))) if r["type"] in SYMMETRIC else (r["type"], r["src"], r["dst"])
        if key in seen:
            continue
        seen.add(key)
        links.append([r["src"], r["dst"], r["type"], round(r["weight"], 3)])

    counts = {}
    for n in nodes:
        counts[n["k"]] = counts.get(n["k"], 0) + 1
    return {"meta": {"build": db_path.parent.name, "exported": datetime.now().strftime("%Y-%m-%d %H:%M"),
                     "counts": counts, "unplaced": len(unplaced)},
            "nodes": nodes, "links": links}


def build_page(g: dict | None = None) -> str:
    """The page with d3 inlined, and the graph too when `g` is given (else it fetches graph.json beside
    it, as the API's /graph does). `</script` / `</` are escaped so no string can close a script tag."""
    page = PAGE.read_text()
    d3 = re.sub(r"</(script)", r"<\\/\1", D3.read_text(), flags=re.I)
    inline = f"<script>{d3}</script>"
    if g is not None:
        data = json.dumps(g, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
        inline += f"\n<script type=\"application/json\" id=\"graph-data\">{data}</script>"
    page, n = re.subn(r'<script src="https://cdnjs[^"]*/d3\.min\.js"[^>]*></script>', lambda _: inline, page)
    if n != 1:
        raise RuntimeError("graph.html: d3 script tag not found")
    return page


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", type=Path, default=config.DB_PATH)
    ap.add_argument("--out", type=Path, default=config.DATA_DIR / "graph")
    ap.add_argument("--single", action="store_true", help="write one self-contained argument-map.html")
    a = ap.parse_args()
    g = export(a.db)
    a.out.mkdir(parents=True, exist_ok=True)
    if a.single:
        f = a.out / "argument-map.html"
        f.write_text(build_page(g))
        print(f"{f}  {f.stat().st_size / 1e6:.1f} MB, {len(g['nodes'])} nodes, {len(g['links'])} links: open it directly")
        return
    (a.out / "graph.json").write_text(json.dumps(g, ensure_ascii=False, separators=(",", ":")))
    shutil.copyfile(PAGE, a.out / "index.html")
    print(f"{a.out}/  {len(g['nodes'])} nodes, {len(g['links'])} links  {g['meta']['counts']}")
    print(f"open it: cd {a.out} && python -m http.server 8002   (then http://localhost:8002)")


if __name__ == "__main__":
    main()
