import { Panel } from "@xyflow/react";
import { useCallback, useMemo, useState, type CSSProperties, type DragEvent } from "react";

import type { Item, SeedKind } from "../api";
import { sendOnEnter, useCanvasCentre, useAskSpot } from "../lib/hooks";
import { AboutModal } from "./AboutModal";
import { fallbackHue } from "../lib/themeColours";
import { useGraph } from "../store/graphs";

/** The drag payload type of a seed (the item as JSON); App's drop handler reads it. */
export const SEED_DRAG_TYPE = "application/x-dip-node";

const KINDS: [SeedKind, string][] = [
    ["theme", "Themes"],
    ["question", "Questions"],
    ["argument", "Arguments"],
    // ["holder", "Holders"],   // hidden for now
    ["image", "Images"],
];

/** The collapsible left panel: a box to ask about the whole corpus, and the seeds to drag onto the canvas.
 *  While it is open, an About button beside the title opens the About box. */
export function SeedsPanel() {
    const open = useGraph(s => s.sideOpen);
    const setOpen = useGraph(s => s.setSideOpen);
    const [about, setAbout] = useState(false);
    const closeAbout = useCallback(() => setAbout(false), []);

    return (
        <Panel position="top-left" className="nowheel">
            <div className="title-row">
                <div className="main-title" onClick={() => setOpen(!open)} data-tip={open ? "Collapse the panel" : "Expand the panel"}>
                    Skinny Dip
                </div>
                {open &&
                    <button className={`main-title${about ? " active" : ""}`} onClick={() => setAbout(!about)}
                        aria-expanded={about} data-tip="About the project">
                        About
                    </button>}
            </div>
            {about && <AboutModal onClose={closeAbout} />}
            {open &&
                <div id="side-panel">
                    <CorpusAsk />
                    <SeedList />
                </div>}
        </Panel>
    );
}

function CorpusAsk() {
    const askCorpus = useGraph(s => s.askCorpus);
    const askSpot = useAskSpot();
    const [question, setQuestion] = useState("");

    const send = () => {
        if (!question.trim()) return;
        askCorpus(question, askSpot());
        setQuestion("");
    };

    return (
        <div className="panel-head corpus-ask">
            <textarea
                className="ask-input"
                rows={question.trim() ? 3 : 1}
                placeholder="Ask a question about the corpus…"
                value={question}
                onChange={e => setQuestion(e.target.value)}
                onKeyDown={sendOnEnter(send)}
            />
            {question.trim() &&
                <div className="ask-row">
                    <span className="count" />
                    <button className="ask-send" onClick={send}>Ask</button>
                </div>}
        </div>
    );
}

function SeedList() {
    const seeds = useGraph(s => s.seeds);
    const status = useGraph(s => s.seedsStatus);
    const error = useGraph(s => s.seedsError);
    const kind = useGraph(s => s.seedKind);
    const loadSeeds = useGraph(s => s.loadSeeds);
    const hues = useGraph(s => s.themeHues);
    const [query, setQuery] = useState("");

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? seeds.filter(s => s.text.toLowerCase().includes(q) || s.title.toLowerCase().includes(q)
            || (s.holder?.name ?? "").toLowerCase().includes(q)) : seeds;
    }, [seeds, query]);

    const onDragStart = (e: DragEvent, item: Item) => {
        e.dataTransfer.setData(SEED_DRAG_TYPE, JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
    };

    // A click (rather than a drag) puts the seed in the middle of the visible canvas, like a drop.
    const addSeed = useGraph(s => s.addSeed);
    const setSideOpen = useGraph(s => s.setSideOpen);
    const canvasCentre = useCanvasCentre();
    const onClick = (item: Item) => {
        addSeed(item, canvasCentre());
        setSideOpen(false);
    };

    return (
        <>
            <div className="panel-head">
                <div className="tabs">
                    {KINDS.map(([k, label]) => (
                        <button key={k} className={k === kind ? "active" : ""} onClick={() => loadSeeds(k, true)}>{label}</button>
                    ))}
                </div>
                <input type="search" placeholder="Filter…" value={query} onChange={e => setQuery(e.target.value)} />
                <div className="count">
                    {status === "loading" && "Loading…"}
                    {status === "error" && <span className="error">Could not load: {error}</span>}
                    {status === "ready" && `${shown.length} of ${seeds.length} · click or drag one onto the canvas`}
                </div>
            </div>
            <div className="seed-list">
                {shown.map(item => item.role === "image" ? (
                    <div key={item.id} className="seed seed-image" draggable onDragStart={e => onDragStart(e, item)} onClick={() => onClick(item)} data-tip={item.text}>
                        <img src={item.url ?? undefined} alt={item.title} loading="lazy" draggable={false} />
                        <div className="seed-title">{item.title}</div>
                        {item.credit && <div className="seed-credit">{item.credit}</div>}
                    </div>
                ) : item.kind === "theme" ? (
                    // in the theme's own colour, as its glow on the canvas (same hue as ThemeNode)
                    <div key={item.id} className="seed seed-theme" draggable onDragStart={e => onDragStart(e, item)} onClick={() => onClick(item)} data-tip={item.text}
                        style={{ "--theme-hue": hues[item.id] ?? fallbackHue(item.id) } as CSSProperties}>
                        <div className="seed-text">{item.title}</div>
                    </div>
                ) : (
                    <div key={item.id} className={`seed seed-${item.kind}`} draggable onDragStart={e => onDragStart(e, item)} onClick={() => onClick(item)} data-tip={item.text}>
                        <div className="seed-text">{item.title}</div>
                    </div>
                ))}
            </div>
        </>
    );
}
