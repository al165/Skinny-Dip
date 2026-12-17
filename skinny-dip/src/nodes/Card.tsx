import { NodeToolbar, Position, type NodeProps } from "@xyflow/react";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

import { MOVES } from "../api";
import { descriptionId } from "../lib/canvas";
import { fallbackHue } from "../lib/themeColours";
import { useShallow } from "zustand/react/shallow";

import { findMark, highlightMark, VOICE_LABEL, withMarks } from "../lib/text";
import { accent, RELATION_STYLE } from "../relations";
import { useGraph } from "../store/graphs";
import { isAnswer, type PassageData, type PassageNode } from "../types";
import { Handles, MovesToolbar, RemoveButton, Rotated } from "./parts";

/** The heading element a card's title is set in: each level down the hierarchy is smaller. */
export type TitleTag = "h2" | "h3" | "h4" | "div";

/** How a card shows its DIP node:
 *  - "title": the title alone, with a +/− button that opens its description card (themes, questions);
 *  - "description": that description card, everything but the title;
 *  - "full": title and everything else on one card (arguments, passages and holders). */
export type CardLayout = "title" | "description" | "full";

/** What every DIP card shares: the frame, the move buttons and Ask. Each node type (ThemeNode,
 *  QuestionNode, …) passes its own class, title tag and layout. A title card and its description card hold
 *  the same DIP node, so moves and Ask work the same on either. */
export function Card({ id, data, selected, className, titleTag, layout }:
    NodeProps<PassageNode> & { className: string, titleTag: TitleTag, layout: CardLayout }) {
    const openAsk = useGraph(s => s.openAsk);
    const textRef = useRef<HTMLParagraphElement>(null);
    const selection = useTextSelection(textRef, selected);
    const verbatim = data.provenance === "verbatim";
    const Title = titleTag;
    const hue = useGraph(s => s.themeHues[data.dipId]);
    // a theme's description card and +/− take its colour (.kind-theme in index.css)
    const themeStyle = data.kind === "theme" ? { "--theme-hue": hue ?? fallbackHue(data.dipId) } as CSSProperties : undefined;

    return (
        <Rotated deg={data.rotation}>
            <div className={`passage-node ${className} kind-${data.kind}${verbatim ? " verbatim" : ""}${selected ? " selected" : ""}`}
                style={layout === "description" ? themeStyle : undefined}>
                <Handles />
                {selected && <RemoveButton id={id} />}
                {layout === "title"
                    ? <Title className="title">{data.title}</Title>
                    : <CardBody data={data} selected={selected} textRef={textRef} TitleTag={layout === "full" ? titleTag : null} />}
            </div>

            {layout === "title" && <DescriptionToggle id={id} dipId={data.dipId} kind={data.kind} style={themeStyle} />}

            {selection.length > 2 &&
                <NodeToolbar position={Position.Top} align="center">
                    <button className="ask-selection-button nodrag" style={accent(RELATION_STYLE.answer.colour)}
                        onMouseDown={e => e.preventDefault() /* keep the text selected */}
                        onClick={() => openAsk(id, selection)}
                        data-tip={selection}>
                        Ask about “{selection.length > 40 ? selection.slice(0, 40) + "…" : selection}”
                    </button>
                </NodeToolbar>}

            <MovesToolbar id={id} moves={MOVES[data.kind] ?? []} pending={data.pending}>
                <button data-tip={RELATION_STYLE.answer.hint} onClick={() => openAsk(id, null)}>
                    Ask
                </button>
            </MovesToolbar>
        </Rotated>
    );
}

/** Text selected inside `ref` while the card is selected (only then is its text selectable); "" otherwise. */
function useTextSelection(ref: RefObject<HTMLElement | null>, selected: boolean) {
    const [picked, setPicked] = useState("");
    useEffect(() => {
        if (!selected) return;
        const onChange = () => {
            const sel = window.getSelection();
            const inside = !!sel && !sel.isCollapsed && !!ref.current?.contains(sel.anchorNode);
            setPicked(inside ? sel.toString().trim() : "");
        };
        onChange();
        document.addEventListener("selectionchange", onChange);
        return () => document.removeEventListener("selectionchange", onChange);
    }, [ref, selected]);
    return selected ? picked : "";
}

/** Marks for the text of this DIP node that questions were asked about (answer nodes with a selection),
 *  so a selection stays highlighted once asked; the tooltip is the question. Drafts count, so the mark
 *  appears as soon as Ask is clicked. */
function useAskedMarks(dipId: string, text: string) {
    // Flat [selection, question, …] strings, so the shallow compare holds when nothing changed.
    const pairs = useGraph(useShallow(s => s.nodes.flatMap(n =>
        isAnswer(n) && n.data.about === dipId && n.data.selection ? [n.data.selection, n.data.question] : [])));
    const marks = [];
    for (let i = 0; i < pairs.length; i += 2)
        marks.push(findMark(text, pairs[i], { className: "asked", tip: pairs[i + 1] || "Being asked about" }));
    return marks;
}

/** The +/− button beside a title card that shows or hides its description card. */
function DescriptionToggle({ id, dipId, kind, style }: { id: string, dipId: string, kind: string, style?: CSSProperties }) {
    const toggleDescription = useGraph(s => s.toggleDescription);
    const shown = useGraph(s => s.nodes.some(n => n.id === descriptionId(dipId)));
    return (
        <NodeToolbar position={Position.Right} align="center">
            <button className={`nodrag toggle-description kind-${kind}`} style={style} data-tip={shown ? "Hide the description" : "Show the description"}
                onClick={() => toggleDescription(id)}>
                {shown ? "−" : "+"}
            </button>
        </NodeToolbar>
    );
}

/** Holder, title (none when TitleTag is null), text, reception, quotes and source. */
function CardBody({ data, selected, textRef, TitleTag }:
    { data: PassageData, selected: boolean, textRef: RefObject<HTMLParagraphElement | null>, TitleTag: TitleTag | null }) {
    const verbatim = data.provenance === "verbatim";
    const sources = data.sources ?? [];
    const asked = useAskedMarks(data.dipId, data.text);
    return (
        <>
            <header>
                {data.holder && <div className={`holder-chip holder-${data.holder.type}`} data-tip={data.holder.type}>{data.holder.name}</div>}
            </header>
            {TitleTag && <TitleTag className="title">{data.title}</TitleTag>}
            <p className={`text${selected ? " nowheel nodrag" : ""}`} ref={textRef}>
                {withMarks(data.text, [verbatim ? highlightMark(data.text, data.highlight) : null, ...asked])}
            </p>

            {data.reception && data.reception.length > 0 &&
                <div className="reception">
                    {data.reception.map((r, i) => (
                        <span key={i} className={`voice voice-${r.voice}`}>{VOICE_LABEL[r.voice] ?? r.voice}{" "}
                            {r.url ? <a className="nodrag" href={r.url} target="_blank" rel="noreferrer">“{r.document}”</a> : `“${r.document}”`}</span>
                    ))}
                </div>}

            {sources.length > 0 && selected &&
                <details className="quote nodrag nowheel">
                    <summary>Quote{sources.length > 1 ? `s (${sources.length})` : ""}</summary>
                    {sources.map((s, i) => (
                        <blockquote key={i} data-tip={s.quote_verified ? "found in the source" : "not found verbatim in the source"}>
                            “{s.quote}”{!s.quote_verified && " ⚠"}
                            <cite>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.document}</a> : s.document}</cite>
                        </blockquote>
                    ))}
                </details>}

            {!sources.length && (data.sourceUrl
                ? <a target="_blank" rel="noreferrer" href={data.sourceUrl} className="source nodrag" data-tip={data.sourceUrl}>{data.document ?? data.title}</a>
                : data.document && !verbatim && <span className="source">{data.document}</span>)}

            {data.notice && <div className="notice">{data.notice}</div>}
        </>
    );
}
