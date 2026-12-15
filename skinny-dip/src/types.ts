// Canvas types: the node and edge shapes React Flow renders, and their data.
// API shapes (what the server returns) live in api.ts.
import type { Edge, Node } from "@xyflow/react";

import type { ImageRelation, Item, Kind, PassageRelation, Provenance, AskSource, Source, Holder } from "./api";

/** Everything an edge can stand for: the API moves, plus three links made on the canvas:
 *  "answer" (card or corpus question → its answer), "cites" (answer → a source it cited) and
 *  "description" (title card → its description card). */
export type Relation = PassageRelation | ImageRelation | "answer" | "cites" | "description";

// --- nodes -------------------------------------------------------------------------------

/** A DIP node (argument, question, theme, holder or passage) as a card. */
export type PassageData = {
    dipId: string,
    kind: Kind,
    title: string,
    text: string,
    rotation: number,
    role?: string | null,
    abstraction?: number | null,
    document?: string | null,
    /** URL of the original document. */
    sourceUrl?: string | null,
    provenance?: Provenance,
    model?: string | null,
    holder?: Holder | null,
    reception?: Item["reception"],
    sources?: Source[],
    highlight?: Item["highlight"],
    /** Relation currently being fetched for this node, if any. */
    pending?: Relation | null,
    /** Last problem when expanding (empty results, offline fallback, server error). */
    notice?: string | null,
};
/** The node types a DIP card can be: one each for themes, questions and arguments (type from the kind,
 *  `cardType`), "description" for the card a theme or question title card opens, and "passage" for the rest
 *  (verbatim passages and holders). Themes and questions are title cards; the others are shown whole. */
export type CardType = "theme" | "question" | "argument" | "description" | "passage";
export type PassageNode = Node<PassageData, CardType>;

const CARD_TYPES: ReadonlySet<string> = new Set<CardType>(["theme", "question", "argument", "description", "passage"]);

/** The node type for a card of `kind` (its title card, for the kinds that have one). */
export const cardType = (kind: Kind): CardType =>
    kind === "theme" || kind === "question" || kind === "argument" ? kind : "passage";

/** A free text note, added from the "+ note" button. */
export type NoteData = {
    colour: string,
    text: string,
    /** Text size in px; absent on notes made before sizes existed (falls back to NOTE_DEFAULT_SIZE). */
    fontSize?: number,
    /** Whole-note styles (a textarea can't style a selection); absent = off. */
    bold?: boolean,
    italic?: boolean,
};
export type NoteNode = Node<NoteData, "note">;

/** A question asked about the whole corpus: the root its answer stems from. */
export type AskData = {
    question: string,
    rotation: number,
};
export type AskNode = Node<AskData, "ask">;

/** draft: the question box is open; loading: asked, waiting; ready: answered; error: the ask failed (box reopens). */
export type AnswerStatus = "draft" | "loading" | "ready" | "error";

/** An LLM answer, linked from the card (or ask node) it answers; its citations add sources linked from it.
 *  It's placed as soon as Ask is clicked, as a draft holding the question box; the answer fills it in. */
export type AnswerData = {
    status: AnswerStatus,
    /** Why the last ask failed (status "error"). */
    error: string | null,
    /** DIP node id of the card asked about; null = a question about the whole corpus. */
    about: string | null,
    question: string,
    selection: string | null,
    answer: string,
    found: boolean,
    sources: AskSource[],
    model: string,
    rotation: number,
};
export type AnswerNode = Node<AnswerData, "answer">;

/** A picture from the image library. */
export type ImageData = {
    slug: string,
    title: string,
    description: string,
    /** Absolute URL of the picture. */
    url: string,
    credit: string | null,
    license: string | null,
    /** Where the image comes from. */
    sourceUrl: string | null,
    rotation: number,
    /** Relation currently being fetched for this node, if any. */
    pending?: Relation | null,
};
export type ImageNode = Node<ImageData, "image">;

/** "loading": the move is being fetched; "ready": its results are listed (or `notice` says why there are none). */
export type ResultsStatus = "loading" | "ready";

/** The results of one move, listed in a node placed where the chosen result will go; picking one turns this
 *  node into it. Transient: it lives only while selected (clicking away removes it) and is never saved. */
export type ResultsData = {
    /** Flow id of the node the move was run on. */
    sourceId: string,
    relation: Relation,
    /** Key into the store's `results` cache. */
    key: string,
    status: ResultsStatus,
    /** Why there are no results (none found, offline fallback, server error). */
    notice: string | null,
};
export type ResultsNode = Node<ResultsData, "results">;

export type NodeType = PassageNode | NoteNode | ImageNode | AskNode | AnswerNode | ResultsNode;

// Type guards. `n.type === "passage"` narrows under TS 7 (tsc -b) but not under TS 6 (vtsls in the editor),
// because xyflow's Node is an intersection with a conditional type. Guards narrow on both.
/** Any DIP card (theme, question, argument, holder or passage), whichever node type draws it. */
export const isPassage = (n: NodeType): n is PassageNode => CARD_TYPES.has(n.type);
export const isNote = (n: NodeType): n is NoteNode => n.type === "note";
export const isImage = (n: NodeType): n is ImageNode => n.type === "image";
export const isAnswer = (n: NodeType): n is AnswerNode => n.type === "answer";
export const isResults = (n: NodeType): n is ResultsNode => n.type === "results";

// --- edges -------------------------------------------------------------------------------

/** `icon`: the random tilt (degrees) and scale its relation icon was given when the edge was made. */
export type RelationEdgeData = { relation: Relation, why: string, score: number, icon: { rotation: number, scale: number } };
export type RelationEdge = Edge<RelationEdgeData, "relation">;
