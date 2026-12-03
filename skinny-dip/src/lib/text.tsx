// Text rendering helpers for cards and answers.
import { Fragment, type ReactNode } from "react";

import type { Item, QuestionSource } from "../api";

/** How a document treats a view, as the start of a reception line ("rejected by the author of “…”"). */
export const VOICE_LABEL: Record<string, string> = {
    argued: "argued in", conceded: "conceded in", reported: "reported in", endorsed: "endorsed by the author of",
    rejected: "rejected by the author of",
};

/** A stretch of a card's text to mark: `className` styles it, `tip` is its tooltip. */
export type Mark = { start: number, end: number, className?: string, tip?: string };

/** Where the quote that led to a passage sits in its text (offsets from the quote check, else a plain search). */
export function highlightMark(text: string, h: Item["highlight"]): Mark | null {
    if (!h) return null;
    const { start, end } = h;
    if (start != null && end != null && start >= 0 && end > start && end <= text.length) return { start, end };
    return findMark(text, h.quote);
}

/** The first place `text` holds `snippet` (runs of whitespace may differ: a selection can turn a line break
 *  into a space), or null. */
export function findMark(text: string, snippet: string, extra: Omit<Mark, "start" | "end"> = {}): Mark | null {
    snippet = snippet.trim();
    if (!snippet) return null;
    let start = text.indexOf(snippet), end = start + snippet.length;
    if (start < 0) {
        const loose = new RegExp(snippet.split(/\s+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
        const m = loose.exec(text);
        if (!m) return null;
        start = m.index;
        end = start + m[0].length;
    }
    return { start, end, ...extra };
}

/** `text` with each mark wrapped in <mark>. Marks may overlap: a stretch under several gets all their
 *  classes and tips. */
export function withMarks(text: string, marks: (Mark | null)[]): ReactNode {
    const ms = marks.filter((m): m is Mark => !!m && m.end > m.start);
    if (!ms.length) return text;
    const cuts = [...new Set([0, text.length, ...ms.flatMap(m => [m.start, m.end])])].sort((a, b) => a - b);
    return cuts.slice(0, -1).map((from, i) => {
        const to = cuts[i + 1];
        const piece = text.slice(from, to);
        const over = ms.filter(m => m.start <= from && m.end >= to);
        if (!over.length) return <Fragment key={from}>{piece}</Fragment>;
        const className = over.map(m => m.className).filter(Boolean).join(" ") || undefined;
        const tip = over.map(m => m.tip).filter(Boolean).join("\n") || undefined;
        return <mark key={from} className={className} data-tip={tip}>{piece}</mark>;
    });
}

const LABEL = /\[([A-Z]\d+)\]/g;

/** Answer text with each [A2]-style label as a chip that adds that source to the canvas. */
export function withCitations(answer: string, sources: QuestionSource[], add: (s: QuestionSource) => void): ReactNode {
    const byLabel = new Map(sources.map(s => [s.label, s]));
    const parts: ReactNode[] = [];
    let last = 0;
    for (const m of answer.matchAll(LABEL)) {
        const src = byLabel.get(m[1]);
        if (!src) continue;
        parts.push(<Fragment key={`t${last}`}>{answer.slice(last, m.index)}</Fragment>);
        parts.push(
            <button key={`c${m.index}`} className={`cite nodrag kind-${src.kind}`} onClick={() => add(src)}
                data-tip={`${src.title}${src.holder ? ` · ${src.holder.name}` : ""}${src.document ? ` · ${src.document}` : ""}\nClick to add it to the canvas`}>
                {m[1]}
            </button>);
        last = m.index + m[0].length;
    }
    parts.push(<Fragment key="end">{answer.slice(last)}</Fragment>);
    return parts;
}
