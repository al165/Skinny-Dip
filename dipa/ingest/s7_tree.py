"""Stage 7 (corpus-wide): the zoom-out tree. Arguments -> questions -> themes.

Arguments are clustered by k-means on embeddings of their title and holder-free summary (so they
group by idea, not by who holds them or which document they come from). Each question is named
as the question its arguments answer, with a state-of-the-debate summary that says who holds
what. Questions are clustered again into themes.

Append-only: once the tree exists, a run keeps its questions and themes (and every text people
edited in the wiki). Arguments without a placement (new, or re-extracted) join the question whose
centroid is nearest, if they are about as close to it as its own members usually are (the 5th
percentile of member-to-centroid similarity); otherwise they go to unsorted. Unsorted arguments
that cluster tightly (at least MIN_QUESTION of them) become new questions (grow), and questions
without a theme get one: the LLM's first pick, or a new theme if none fits (home_questions).
Everything else stays in wiki/unsorted.md. --recluster rebuilds the tree from scratch and drops
manual placements. Placements live in the `placements` table, keyed by argument id, so they
survive stage 5.

The tree is a primary tree plus cross-links (link_also, table `also_in`): an argument can also
bear on other questions, and a question can also belong to other themes. The LLM judges both:
every theme against each question, and, for each question, the arguments filed elsewhere that sit
nearly as close to it as to their own question. Its answers are cached, so reruns are cheap."""
import collections
import hashlib
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from dipa import config, db
from dipa.ingest.common import ask_all, fmt_secs, log

# "issue" is the old name for a question: kept in the prompt so cached stage-7 answers stay valid.
ABSTRACTION = """abstraction: 1-5, the scope of what this issue or theme covers.
  3 = a point about one particular topic, 4 = a general question across many cases, 5 = a sweeping question about technology, society or the world"""

QUESTION_SCHEMA = {"type": "object", "properties": {
    "question": {"type": "string"}, "summary": {"type": "string"},
    "abstraction": {"type": "integer", "minimum": 1, "maximum": 5}},
    "required": ["question", "summary", "abstraction"]}

QUESTION_PROMPT = """These {n} views were grouped together because they address related questions. Each line: who holds it, then the view.

{body}

Return JSON with:
- question: the one open question these views answer or take sides on, as a question of at most 12 words ("Is AGI a useful goal for AI research?", "Who should decide what data AI is trained on?"). Specific, not generic ("What about AI?" is too vague).
- summary: 2-4 sentences on the state of the debate: the main positions, who holds each (use the holders' names as given), and where they disagree. If everyone agrees, say so. Only use what the views say.
- {abstraction}"""

THEME_SCHEMA = {"type": "object", "properties": {
    "title": {"type": "string"}, "summary": {"type": "string"},
    "abstraction": {"type": "integer", "minimum": 1, "maximum": 5}},
    "required": ["title", "summary", "abstraction"]}

THEME_PROMPT = """These {n} questions are debated in a research corpus about AI and design. They were grouped together because they are related.

{body}

Return JSON with:
- title: a 2-6 word name for what they share (specific, not "AI discussion").
- summary: 2-4 sentences on the theme and its main tensions.
- {abstraction}"""


MIN_QUESTION = 4    # unsorted arguments that cluster at least this tightly become a new question
ALSO_TOP = 3        # an argument is a candidate for its 3 nearest questions besides its own...
ALSO_MARGIN = 0.04  # ...if it is within this similarity of its nearest one
ALSO_THRESHOLD = 0.6  # an argument link counts if also_score >= this (calibrated on hand-checked pairs)
ALSO_CAP = 1.0      # a question takes at most this many cross-linked arguments per argument filed under it
MAX_THEMES = 3

THEMES_SCHEMA = {"type": "object", "properties": {"themes": {"type": "array", "items": {"type": "integer"}}},
                 "required": ["themes"]}

THEMES_PROMPT = """A research corpus about AI and design is organised into these themes:

{themes}

Which themes does this question belong to?

Question: {question}
{summary}

Return JSON with:
- themes: the numbers of every theme this question substantially belongs to, best fit first (usually 1, at most 3). A theme it only touches in passing does not count. [] if none fits."""

ALSO_SYSTEM = "You judge whether a view belongs in a debate. Be strict."
ALSO_SCHEMA = {"type": "object", "properties": {"strength": {"type": "integer", "minimum": 1, "maximum": 3}},
               "required": ["strength"]}

# One call per (argument, question) pair, scored from the digit probabilities (as stage 8 does):
# a batched 1-3 rating was too noisy per view to be useful.
ALSO_PROMPT = """Question: {question}
{summary}

A view filed under another question ("{own}"), held by {holder}:
{view}

Does this view also belong in the debate on the question at the top, as well as in its own? Answer with one digit:
3 = yes: it directly answers the question at the top or takes a clear side on it; someone reading that debate would miss it
2 = partly: it is relevant background, but its point is about its own question
1 = no: it only shares a topic or a keyword"""


def also_score(probs: dict[int, float]) -> float:
    """How strongly the judge says the view belongs: P(3) + half of P(2)."""
    return probs.get(3, 0.0) + 0.5 * probs.get(2, 0.0)


def _judge_also(conn, prompt: str) -> dict[int, float] | None:
    from dipa import llm
    from dipa.ingest.common import _db_lock
    payload = {"prompt": prompt, "system": ALSO_SYSTEM, "schema": ALSO_SCHEMA, "logprobs": True}
    with _db_lock:
        h, hit = db.cache_get(conn, "also_pair", payload, config.LLM_MODEL)
    if hit is not None:
        return {int(k): v for k, v in hit.items()}
    t0 = time.time()
    try:
        res, lp = llm.generate(prompt, schema=ALSO_SCHEMA, system=ALSO_SYSTEM, temperature=0.0, logprobs=True)
    except llm.LLMError as e:
        log(f"    cross-link judgement skipped (retried next run): {e}")
        return None
    probs = llm.digit_probs(lp, "strength", 1, 3) or {int(res["strength"]): 1.0}
    with _db_lock:
        db.cache_put(conn, "also_pair", h, config.LLM_MODEL, probs, time.time() - t0)
    return probs


def also_prompt(q, a, own_title: str) -> str:
    return ALSO_PROMPT.format(question=q["title"], summary=(q["summary"] or "")[:600], own=own_title,
                              holder=a["holder"], view=a["summary"][:600])


def holder_free(tpl: str | None, title: str | None) -> str:
    """Title + summary without the holder's name, for clustering by idea."""
    body = re.sub(r"\{holder\}\s+\w+\s+(that\s+)?", "", tpl or "")
    return f"{title or ''}. {body}".strip()


def _kmeans(mat: np.ndarray, k: int) -> np.ndarray:
    from sklearn.cluster import KMeans  # here, not at the top: the API imports this module and has no sklearn
    k = max(1, min(k, len(mat)))
    if k == 1:
        return np.zeros(len(mat), dtype=int)
    return KMeans(n_clusters=k, n_init=10, random_state=0).fit_predict(mat)


def _node_id(prefix: str, members: list[str]) -> str:
    return prefix + hashlib.sha1("|".join(sorted(members)).encode()).hexdigest()[:10]


def run(conn, recluster: bool = False):
    from dipa import wiki
    if not recluster and conn.execute("SELECT count(*) FROM nodes WHERE kind='question'").fetchone()[0]:
        place_new(conn)
        grow(conn)
        home_questions(conn)
    else:
        build(conn)
    wiki.apply_overrides(conn)  # manual theme moves first, so link_also knows each question's primary theme
    link_also(conn)


def _args(conn):
    return conn.execute(
        "SELECT n.*, h.name AS holder FROM nodes n LEFT JOIN holders h ON h.id=n.holder_id "
        "WHERE n.kind='argument' AND n.summary IS NOT NULL ORDER BY n.id").fetchall()


def _question_space(conn, vec_of: dict):
    """Question ids, unit centroids of their placed arguments, and the similarity floor (5th
    percentile of member-to-centroid similarity). Questions with no placed argument are left out."""
    questions = {r["id"] for r in conn.execute("SELECT id FROM nodes WHERE kind='question'")}
    members = collections.defaultdict(list)
    for r in conn.execute("SELECT argument_id, question_id FROM placements"):
        if r["question_id"] in questions and r["argument_id"] in vec_of:
            members[r["question_id"]].append(vec_of[r["argument_id"]])
    ids = sorted(members)
    if not ids:
        return [], None, 0.0, members
    cents = np.stack([np.mean(members[i], axis=0) for i in ids])
    cents /= np.linalg.norm(cents, axis=1, keepdims=True)
    own = [float(v @ cents[k]) for k, i in enumerate(ids) for v in members[i]]
    return ids, cents, float(np.percentile(own, 5)) if own else 0.0, members


def _question_prompt(g) -> str:
    per = max(120, 7000 // len(g))
    body = "\n".join(f"- [{a['holder']}] {a['summary'][:per]}" for a in g)
    return QUESTION_PROMPT.format(n=len(g), body=body, abstraction=ABSTRACTION)


def _new_node(conn, nid, kind, out, title_key):
    conn.execute("INSERT INTO nodes(id, kind, level, title, summary, abstraction, origin, model) VALUES (?,?,?,?,?,?,?,?)",
                 (nid, kind, 2 if kind == "question" else 3, out[title_key].strip(), out["summary"].strip(),
                  out["abstraction"], "synthesised", config.LLM_MODEL))


def place_new(conn):
    """Keep the tree; put arguments without a placement into the nearest question or unsorted."""
    args = conn.execute("SELECT * FROM nodes WHERE kind='argument' AND summary IS NOT NULL ORDER BY id").fetchall()
    questions = {r["id"] for r in conn.execute("SELECT id FROM nodes WHERE kind='question'")}
    placed = {r["argument_id"]: r for r in conn.execute("SELECT * FROM placements")}
    if not placed:  # a tree built before placements existed: adopt it
        conn.executemany("INSERT INTO placements VALUES (?,?, 'auto')",
                         [(a["id"], a["parent_id"]) for a in args if a["parent_id"] in questions])
        conn.commit()
        placed = {r["argument_id"]: r for r in conn.execute("SELECT * FROM placements")}
    vecs = db.embed_cached(conn, [holder_free(a["summary_tpl"], a["title"]) for a in args])
    vec_of = {a["id"]: v for a, v in zip(args, vecs)}
    ids, cents, floor, _ = _question_space(conn, vec_of)
    if not ids:
        log("  tree: no argument is placed in an existing question; building the tree from scratch")
        build(conn)
        return
    new_in, new_out = 0, 0
    with db.tx(conn):
        for a in args:
            p = placed.get(a["id"])
            if p is not None and (p["question_id"] is None or p["question_id"] in questions):
                continue  # placed already (or deliberately unsorted)
            sims = cents @ vec_of[a["id"]]
            best = int(np.argmax(sims))
            question = ids[best] if sims[best] >= floor else None
            conn.execute("INSERT OR REPLACE INTO placements VALUES (?,?, 'auto')", (a["id"], question))
            new_in += question is not None
            new_out += question is None
    unsorted = conn.execute("SELECT count(*) FROM placements WHERE question_id IS NULL").fetchone()[0]
    log(f"  tree: kept {len(questions)} questions; placed {new_in} new argument(s), {new_out} to unsorted "
        f"(similarity floor {floor:.2f}); {unsorted} unsorted in all · no LLM calls (--recluster rebuilds)")


def build(conn):
    """The whole tree from scratch: cluster, name every question and theme with the LLM."""
    args = _args(conn)
    if len(args) < 4:
        log("  tree: too few summarised arguments (run stage 6 first)")
        return
    vecs = db.embed_cached(conn, [holder_free(a["summary_tpl"], a["title"]) for a in args])
    k = config.QUESTION_COUNT or round(1.2 * math.sqrt(len(args)))
    labels = _kmeans(vecs, k)
    groups = [[args[j] for j in np.where(labels == c)[0]] for c in sorted(set(labels))]

    prompts = [_question_prompt(g) for g in groups]
    answers = ask_all(conn, "question", prompts, QUESTION_SCHEMA)
    secs = sum(a[1] for a in answers)

    with db.tx(conn):
        conn.execute("UPDATE nodes SET parent_id=NULL WHERE kind='argument'")
        conn.execute("DELETE FROM nodes WHERE kind IN ('question', 'theme')")
        n_manual = conn.execute("SELECT count(*) FROM placements WHERE method='manual'").fetchone()[0]
        if n_manual:
            log(f"  tree: rebuilding drops {n_manual} manual placement(s) and edited question/theme texts")
        conn.execute("DELETE FROM placements")
        conn.execute("DELETE FROM also_in")
        conn.execute("DELETE FROM overrides WHERE target LIKE 'i%' OR target LIKE 't%'")
        questions = []
        for g, (out, _, _) in zip(groups, answers):
            iid = _node_id("i", [a["id"] for a in g])
            _new_node(conn, iid, "question", out, "question")
            conn.executemany("UPDATE nodes SET parent_id=? WHERE id=?", [(iid, a["id"]) for a in g])
            conn.executemany("INSERT OR REPLACE INTO placements VALUES (?,?, 'auto')", [(a["id"], iid) for a in g])
            questions.append((iid, out["question"].strip(), out["summary"].strip()))

    ivecs = db.embed_cached(conn, [f"{q} {s}" for _, q, s in questions])
    k2 = config.THEME_COUNT or max(2, round(math.sqrt(len(questions))))
    labels2 = _kmeans(ivecs, k2)
    tgroups = [[questions[j] for j in np.where(labels2 == t)[0]] for t in sorted(set(labels2))]
    tprompts = [THEME_PROMPT.format(n=len(g), abstraction=ABSTRACTION,
                                    body="\n".join(f"- {q} ({s[:300]})" for _, q, s in g)) for g in tgroups]
    tanswers = ask_all(conn, "theme", tprompts, THEME_SCHEMA)
    secs += sum(a[1] for a in tanswers)
    with db.tx(conn):
        for g, (out, _, _) in zip(tgroups, tanswers):
            tid = _node_id("t", [i for i, _, _ in g])
            _new_node(conn, tid, "theme", out, "title")
            conn.executemany("UPDATE nodes SET parent_id=? WHERE id=?", [(tid, i) for i, _, _ in g])
    sizes = collections.Counter(len(g) for g in groups)
    log(f"  tree: {len(args)} arguments -> {len(groups)} questions (sizes {min(sizes)}-{max(sizes)}) -> "
        f"{len(tgroups)} themes · LLM time {fmt_secs(secs)}")


def grow(conn):
    """New questions from the unsorted arguments: k-means over them at the existing questions'
    median size; a cluster whose members sit within the similarity floor of its centroid (at least
    MIN_QUESTION of them) becomes a question, named by the same prompt as in build. Arguments
    someone moved to unsorted by hand stay there."""
    args = _args(conn)
    by_id = {a["id"]: a for a in args}
    uns = [by_id[r[0]] for r in conn.execute(
        "SELECT argument_id FROM placements WHERE question_id IS NULL AND method='auto' ORDER BY argument_id")
        if r[0] in by_id]
    if len(uns) < MIN_QUESTION:
        return
    vecs = db.embed_cached(conn, [holder_free(a["summary_tpl"], a["title"]) for a in args])
    vec_of = {a["id"]: v for a, v in zip(args, vecs)}
    ids, _, floor, members = _question_space(conn, vec_of)
    size = int(np.median([len(members[i]) for i in ids])) if ids else 20
    uvecs = np.stack([vec_of[a["id"]] for a in uns])
    labels = _kmeans(uvecs, max(1, round(len(uns) / max(size, MIN_QUESTION))))
    groups = []
    for c in sorted(set(labels)):
        idx = np.where(labels == c)[0]
        cent = uvecs[idx].mean(axis=0)
        cent /= np.linalg.norm(cent)
        keep = [uns[j] for j in idx if float(uvecs[j] @ cent) >= floor]
        if len(keep) >= MIN_QUESTION:
            groups.append(keep)
    if not groups:
        log(f"  tree: {len(uns)} unsorted argument(s) form no question of {MIN_QUESTION}+")
        return
    answers = ask_all(conn, "question", [_question_prompt(g) for g in groups], QUESTION_SCHEMA)
    with db.tx(conn):
        for g, (out, _, _) in zip(groups, answers):
            iid = _node_id("i", [a["id"] for a in g])
            if conn.execute("SELECT 1 FROM nodes WHERE id=?", (iid,)).fetchone():
                continue
            _new_node(conn, iid, "question", out, "question")
            conn.executemany("UPDATE nodes SET parent_id=? WHERE id=?", [(iid, a["id"]) for a in g])
            conn.executemany("INSERT OR REPLACE INTO placements VALUES (?,?, 'auto')", [(a["id"], iid) for a in g])
    n = sum(len(g) for g in groups)
    log(f"  tree: {len(groups)} new question(s) from {n} of {len(uns)} unsorted arguments "
        f"(sizes {min(map(len, groups))}-{max(map(len, groups))}) · LLM time {fmt_secs(sum(a[1] for a in answers))}")


def _qtext(q) -> str:
    return f"{q['title']} {q['summary'] or ''}"


def _theme_picks(conn, questions, themes) -> tuple[list[list[str]], float]:
    """For each question, the ids of the themes the LLM says it belongs to, best fit first."""
    listing = "\n".join(f"{n}. {t['title']}: {(t['summary'] or '')[:300]}" for n, t in enumerate(themes, 1))
    prompts = [THEMES_PROMPT.format(themes=listing, question=q["title"], summary=(q["summary"] or "")[:600])
               for q in questions]
    answers = ask_all(conn, "themes", prompts, THEMES_SCHEMA)
    picks = []
    for out, _, _ in answers:
        nums = [n for n in out.get("themes") or [] if isinstance(n, int) and 1 <= n <= len(themes)]
        picks.append([themes[n - 1]["id"] for n in dict.fromkeys(nums)][:MAX_THEMES])
    return picks, sum(a[1] for a in answers)


def home_questions(conn):
    """A theme for every question that has none (new ones from grow): the LLM's first pick, unless
    it picks none or the question sits further from that theme than the theme's own questions
    usually do (5th percentile). Those left over form new themes, named as in build."""
    themes = conn.execute("SELECT * FROM nodes WHERE kind='theme' ORDER BY id").fetchall()
    questions = conn.execute("SELECT * FROM nodes WHERE kind='question' ORDER BY id").fetchall()
    tids = [t["id"] for t in themes]
    loose = [q for q in questions if q["parent_id"] not in tids]
    if not loose:
        return
    qvec = dict(zip([q["id"] for q in questions], db.embed_cached(conn, [_qtext(q) for q in questions])))
    homed = [q for q in questions if q["parent_id"] in tids]
    cent = {}
    for t in tids:
        vs = [qvec[q["id"]] for q in homed if q["parent_id"] == t]
        if vs:
            c = np.mean(vs, axis=0)
            cent[t] = c / np.linalg.norm(c)
    own = [float(qvec[q["id"]] @ cent[q["parent_id"]]) for q in homed]
    floor = float(np.percentile(own, 5)) if own else 0.0
    picks, secs = _theme_picks(conn, loose, themes) if themes else ([[] for _ in loose], 0.0)
    homeless, n_homed = [], 0
    with db.tx(conn):
        for q, p in zip(loose, picks):
            if p and (p[0] not in cent or float(qvec[q["id"]] @ cent[p[0]]) >= floor):
                conn.execute("UPDATE nodes SET parent_id=? WHERE id=?", (p[0], q["id"]))
                n_homed += 1
            else:
                homeless.append(q)
    new_themes = 0
    if len(homeless) == 1 and cent:  # one question can't make a theme: its nearest
        q = homeless[0]
        best = max(cent, key=lambda t: float(qvec[q["id"]] @ cent[t]))
        conn.execute("UPDATE nodes SET parent_id=? WHERE id=?", (best, q["id"]))
        conn.commit()
    elif homeless:
        hv = np.stack([qvec[q["id"]] for q in homeless])
        labels = _kmeans(hv, max(1, round(len(homeless) / 6)))
        tgroups = [[homeless[j] for j in np.where(labels == c)[0]] for c in sorted(set(labels))]
        prompts = [THEME_PROMPT.format(n=len(g), abstraction=ABSTRACTION,
                                       body="\n".join(f"- {q['title']} ({(q['summary'] or '')[:300]})" for q in g))
                   for g in tgroups]
        answers = ask_all(conn, "theme", prompts, THEME_SCHEMA)
        secs += sum(a[1] for a in answers)
        with db.tx(conn):
            for g, (out, _, _) in zip(tgroups, answers):
                tid = _node_id("t", [q["id"] for q in g])
                if not conn.execute("SELECT 1 FROM nodes WHERE id=?", (tid,)).fetchone():
                    _new_node(conn, tid, "theme", out, "title")
                    new_themes += 1
                conn.executemany("UPDATE nodes SET parent_id=? WHERE id=?", [(tid, q["id"]) for q in g])
    log(f"  tree: {len(loose)} question(s) without a theme: {n_homed} joined an existing theme, "
        f"{len(homeless)} went to {new_themes} new theme(s) · LLM time {fmt_secs(secs)}")


def link_also(conn):
    """Cross-links (table also_in, method auto), recomputed each run; manual and rejected links
    are kept. Questions -> themes: every theme the LLM picks besides the primary. Arguments ->
    questions: candidates are the arguments filed elsewhere that have this question among their
    ALSO_TOP nearest, within ALSO_MARGIN of their nearest and above the similarity floor. Each pair
    is judged on its own (also_score from the digit probabilities); a question keeps at most
    ALSO_CAP x its own size, most confident first."""
    themes = conn.execute("SELECT * FROM nodes WHERE kind='theme' ORDER BY id").fetchall()
    questions = conn.execute("SELECT * FROM nodes WHERE kind='question' ORDER BY id").fetchall()
    args = _args(conn)
    if not questions:
        return
    picks, secs = _theme_picks(conn, questions, themes) if len(themes) > 1 else ([[] for _ in questions], 0.0)
    rows = [(q["id"], t, "auto", None) for q, p in zip(questions, picks) for t in p if t != q["parent_id"]]
    n_qt = len(rows)

    vecs = db.embed_cached(conn, [holder_free(a["summary_tpl"], a["title"]) for a in args])
    vec_of = {a["id"]: v for a, v in zip(args, vecs)}
    ids, cents, floor, _ = _question_space(conn, vec_of)
    cand = collections.defaultdict(list)  # question id -> candidate arguments, in id order
    if ids:
        sims = vecs @ cents.T
        for i, a in enumerate(args):
            if a["parent_id"] not in ids:
                continue  # unsorted: no question is close enough
            best = float(sims[i].max())
            for j in np.argsort(-sims[i])[:ALSO_TOP + 1]:
                if ids[j] != a["parent_id"] and sims[i, j] >= max(best - ALSO_MARGIN, floor):
                    cand[ids[j]].append(a)
    qrow = {q["id"]: q for q in questions}
    pairs = [(a, qid) for qid in sorted(cand) for a in cand[qid]]
    prompts = [also_prompt(qrow[qid], a, qrow[a["parent_id"]]["title"]) for a, qid in pairs]
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=max(1, config.LLM_PARALLEL)) as pool:
        judged = list(pool.map(lambda pr: _judge_also(conn, pr), prompts))
    secs += time.time() - t0
    n_cand, n_skipped = len(pairs), sum(j is None for j in judged)
    strong = collections.defaultdict(list)  # question id -> (score, argument id) that pass
    for (a, qid), probs in zip(pairs, judged):
        if probs and also_score(probs) >= ALSO_THRESHOLD:
            strong[qid].append((also_score(probs), a["id"]))
    n_strong, n_capped = sum(map(len, strong.values())), 0
    size = collections.Counter(a["parent_id"] for a in args)
    for qid in sorted(strong):  # broad questions attract links: keep the most confident, up to ALSO_CAP x own size
        cap = max(1, math.ceil(ALSO_CAP * size[qid]))
        keep = sorted(strong[qid], reverse=True)[:cap]
        n_capped += len(strong[qid]) - len(keep)
        rows += [(aid, qid, "auto", round(sc, 3)) for sc, aid in keep]

    with db.tx(conn):
        conn.execute("DELETE FROM also_in WHERE method='auto' OR child_id NOT IN (SELECT id FROM nodes) "
                     "OR parent_id NOT IN (SELECT id FROM nodes)")
        conn.executemany("INSERT OR IGNORE INTO also_in(child_id, parent_id, method, weight) VALUES (?,?,?,?)", rows)
    n_args = len(rows) - n_qt
    multi = conn.execute("SELECT count(DISTINCT child_id) FROM also_in a JOIN nodes n ON n.id=a.child_id "
                         "WHERE n.kind='question' AND a.method!='rejected'").fetchone()[0]
    log(f"  tree: cross-links: {n_qt} extra theme(s) ({multi} of {len(questions)} questions in 2+ themes); "
        f"{n_args} of {n_cand} candidate argument links to other questions ({n_strong} scored >= {ALSO_THRESHOLD}, "
        f"{n_capped} over a question's cap, {n_skipped} not judged) · time {fmt_secs(secs)}")
