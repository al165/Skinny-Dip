// The canvas state (zustand): nodes and edges, the seeds list, cached move results, and the
// results panel. Node and edge constructors are in build.ts.
import { applyEdgeChanges, applyNodeChanges, type OnEdgesChange, type OnNodesChange, type XYPosition } from "@xyflow/react";
import { create } from "zustand";

import {
    apiUrl, fetchNodes, postAsk,
    type ActionResult, type Item, type AskSource, type SeedKind,
} from "../api";
import { descriptionId, flowId, imageFlowId, randomRotation, resultFlowId, selectOnly, sizeOf } from "../lib/canvas";
import { themeHues } from "../lib/themeColours";
import { NODE_WIDTH, RELATION_STYLE } from "../relations";
import {
    isAnswer, isImage, isNote, isPassage,
    type AnswerData, type AnswerNode, type NodeType, type NoteData, type PassageData, type AskNode, type Relation, type RelationEdge,
} from "../types";
import { STARTUP_BOARD, type BoardContent } from "./board";
import { descriptionNode, fetchAction, imageNode, makeEdge, noteNode, passageNode, toPassageData } from "./build";

type Status = "idle" | "loading" | "ready" | "error";

/** The results panel: the results of one move run on one node. */
export type Picker = {
    sourceId: string,
    relation: Relation,
    /** Key into `results`. */
    key: string,
    status: Status,
    notice: string | null,
};

type Store = {
    nodes: NodeType[],
    /** The node an action just added (or went back to), for the canvas to pan to; `n` makes each request new. */
    focus: { id: string, n: number } | null,
    edges: RelationEdge[],
    onNodesChange: OnNodesChange<NodeType>,
    onEdgesChange: OnEdgesChange<RelationEdge>,

    seedKind: SeedKind,
    /** Each theme's glow hue by DIP id (lib/themeColours.ts), from the whole theme list, loaded once. */
    themeHues: Record<string, number>,
    loadThemeHues: () => Promise<void>,
    seeds: Item[],
    seedsStatus: Status,
    seedsError: string | null,
    loadSeeds: (kind?: SeedKind, shuffled?: boolean) => Promise<void>,

    /** Move results per `${dipId}:${relation}` (images: `${flowId}:${relation}`), cached so reopening the same
     *  move doesn't refetch. */
    results: Record<string, ActionResult[]>,
    /** The move whose results are shown in the results panel, or null when it's closed. */
    picker: Picker | null,
    /** Flow ids added per `${sourceFlowId}:${relation}`: what "added" means in the results panel and how
     *  siblings are placed. Kept apart from edges because links to image nodes are not drawn. */
    chosen: Record<string, string[]>,

    /** Drop a seed on the canvas at `position`: an image, or a DIP node as its card. A seed already on the
     *  canvas (dropped before, or reached by a move) is selected and centred instead of added again. */
    addSeed: (item: Item, position: XYPosition) => void,
    /** Open (or, if it's open, close) the description card of a theme or question title card. */
    toggleDescription: (titleId: string) => void,
    addNote: (position: XYPosition) => void,
    updateNote: (flowId: string, data: Partial<NoteData>) => void,
    /** Raise a note's height to `height` px if it is shorter; never shrinks it. */
    growNote: (flowId: string, height: number) => void,
    /** Run a move on a node and open the results panel; nothing is added until `choose`. */
    expand: (flowId: string, relation: Relation) => Promise<void>,
    /** Add the chosen result to the canvas, linked to the picker's source node, and close the panel. */
    choose: (result: ActionResult) => void,
    closePicker: () => void,

    /** Whether the seeds panel on the left is expanded; it collapses when a seed is dropped or a question asked. */
    sideOpen: boolean,
    setSideOpen: (open: boolean) => void,

    /** Ask about the whole corpus (from the seeds panel): places an ask node at `at` with its answer
     *  node below, already asking. */
    askCorpus: (question: string, at: XYPosition) => Promise<void>,
    /** Place a draft answer node (an open question box) linked from a card (flow id), about a selection
     *  in it if given. An unasked draft for the same card and selection is selected instead. */
    openAsk: (sourceId: string, selection?: string | null) => void,
    /** Ask a draft (or failed) answer node's question; the answer fills that node in. */
    submitAsk: (answerId: string, question: string) => Promise<void>,
    updateAnswer: (answerId: string, data: Partial<AnswerData>) => void,
    /** Add a source an answer drew on to the canvas, linked from that answer node by a Cites edge. */
    addCited: (answerId: string, result: AskSource) => void,

    removeNode: (flowId: string) => void,
    clear: () => void,
    /** Replace the canvas with a saved board (see board.ts); the caller sets the viewport. */
    loadBoard: (board: Omit<BoardContent, "viewport">) => void,
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useGraph = create<Store>((set, get) => {
    // Narrow on `type` before touching `data`: inside each branch TS knows which data shape it has,
    // so the spread stays a valid node of that type instead of a mix.
    const patchPassage = (id: string, data: Partial<PassageData>) =>
        set({ nodes: get().nodes.map((n): NodeType => n.id === id && isPassage(n) ? { ...n, data: { ...n.data, ...data } } : n) });
    const patchNote = (id: string, data: Partial<NoteData>) =>
        set({ nodes: get().nodes.map((n): NodeType => n.id === id && isNote(n) ? { ...n, data: { ...n.data, ...data } } : n) });
    const setPending = (id: string, pending: Relation | null) =>
        set({
            nodes: get().nodes.map((n): NodeType =>
                n.id !== id ? n
                    : isPassage(n) ? { ...n, data: { ...n.data, pending } }
                        : isImage(n) ? { ...n, data: { ...n.data, pending } } : n),
        });

    /** Ask the canvas to centre `id` (see FocusOnAction in App.tsx). */
    const focusOn = (id: string) => set({ focus: { id, n: (get().focus?.n ?? 0) + 1 } });

    /** Add `node` to the canvas, or, if a node with its id is already there, select and centre that one. */
    const addOrSelect = (node: NodeType) => {
        const { nodes } = get();
        if (nodes.some(n => n.id === node.id)) {
            set({ nodes: selectOnly(nodes, node.id) });
            focusOn(node.id);
        } else set({ nodes: [...selectOnly(nodes), node] });
    };

    /** Add `result` to the canvas linked from `sourceId` by `relation`, converging on the node if it's already
     *  there. Shared by the results panel and the answer nodes' citations. */
    const link = (sourceId: string, relation: Relation, result: ActionResult) => {
        const { nodes, edges, chosen } = get();
        const parent = nodes.find(n => n.id === sourceId);
        if (!parent) return;

        const isPic = result.type === "image";
        const targetId = resultFlowId(result);
        const chosenKey = `${sourceId}:${relation}`;
        const linked = chosen[chosenKey] ?? [];
        if (linked.includes(targetId)) {
            set({ nodes: selectOnly(nodes, targetId) });
            focusOn(targetId);
            return;
        }

        let newNodes: NodeType[];
        if (nodes.some(n => n.id === targetId)) {
            // Converge: link to the node that's already on the canvas and select it.
            newNodes = selectOnly(nodes, targetId);
        } else {
            const position = RELATION_STYLE[relation].place(parent.position, sizeOf(parent), linked.length);
            const node = isPic
                ? imageNode(targetId, position, result, apiUrl(result.url ?? ""))
                : passageNode(targetId, position, toPassageData(result));
            newNodes = [...selectOnly(nodes), node];
        }
        // No edges to or from image nodes: pictures sit next to what they illustrate, unlinked.
        const drawEdge = !isPic && !isImage(parent);
        set({
            nodes: newNodes,
            edges: drawEdge ? [...edges, makeEdge(parent.id, targetId, relation, result)] : edges,
            chosen: { ...chosen, [chosenKey]: [...linked, targetId] },
        });
        focusOn(targetId);
    };

    const patchAnswer = (id: string, data: Partial<AnswerData>) =>
        set({ nodes: get().nodes.map((n): NodeType => n.id === id && isAnswer(n) ? { ...n, data: { ...n.data, ...data } } : n) });

    /** An answer node with nothing answered yet. */
    const newAnswer = (position: XYPosition, data: Pick<AnswerData, "status" | "about" | "question" | "selection">): AnswerNode => ({
        id: `answer-${crypto.randomUUID()}`, type: "answer", position, selected: true,
        data: { ...data, error: null, answer: "", found: true, sources: [], model: "", rotation: randomRotation() },
    });

    return {
        // The page starts with the autosaved board, if there is one.
        nodes: STARTUP_BOARD?.nodes ?? [],
        edges: STARTUP_BOARD?.edges ?? [],
        focus: null,
        onNodesChange: (changes) => set({ nodes: applyNodeChanges(changes, get().nodes) }),
        onEdgesChange: (changes) => set({ edges: applyEdgeChanges(changes, get().edges) }),

        seedKind: "question",
        seeds: [],
        seedsStatus: "idle",
        seedsError: null,
        themeHues: {},
        loadThemeHues: async () => {
            try {
                // Its own request, unshuffled, so the hues don't depend on which seeds tab is open.
                set({ themeHues: themeHues((await fetchNodes("theme")).map(t => t.id)) });
            } catch (e) {
                console.error("Could not load the themes for their colours", e);   // ThemeNode falls back
            }
        },

        loadSeeds: async (kind = get().seedKind, shuffled = true) => {
            if (get().seedsStatus === "loading") return;
            set({ seedKind: kind, seedsStatus: "loading", seedsError: null });
            try {
                let seeds = await fetchNodes(kind);
                if (shuffled) {
                    for (let i = seeds.length - 1; i > 0; i--) {
                        const j = Math.floor(Math.random() * (i + 1));
                        [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
                    }
                }
                set({ seeds, seedsStatus: "ready" });
            } catch (e) {
                console.error(e);
                set({ seedsStatus: "error", seedsError: errorText(e) });
            }
        },

        results: {},
        picker: null,
        chosen: STARTUP_BOARD?.chosen ?? {},

        addSeed: (item, position) => {
            if (item.role === "image") {
                // Keyed by slug, like image results from the Images move, so both paths reach one node.
                // The library already gives an absolute URL.
                const at = { x: position.x - NODE_WIDTH / 2, y: position.y - 100 };
                addOrSelect(imageNode(imageFlowId(item.slug ?? item.id), at, item, item.url ?? ""));
                return;
            }
            // flowId, like a move's results: a seed and the same node reached by a move are one card.
            addOrSelect(passageNode(flowId(item.id), { x: position.x - NODE_WIDTH / 2, y: position.y - 40 }, toPassageData(item)));
        },

        toggleDescription: (titleId) => {
            const { nodes, edges } = get();
            const title = nodes.find(n => n.id === titleId);
            if (!title || !isPassage(title) || (title.type !== "theme" && title.type !== "question")) return;
            const textId = descriptionId(title.data.dipId);
            if (nodes.some(n => n.id === textId)) {
                get().removeNode(textId);
                return;
            }
            const text = descriptionNode(title, RELATION_STYLE.description.place(title.position, sizeOf(title, 80), 0));
            set({
                nodes: [...selectOnly(nodes), text],
                edges: [...edges, makeEdge(titleId, textId, "description", { why: "description", score: 1 })],
            });
            focusOn(textId);
        },

        addNote: (position) => set({ nodes: [...selectOnly(get().nodes), noteNode(position)] }),

        updateNote: patchNote,
        growNote: (id, height) => {
            const note = get().nodes.find(n => n.id === id);
            if (!note || !isNote(note) || (note.height ?? 0) >= height) return;
            set({ nodes: get().nodes.map((n): NodeType => n.id === id ? { ...n, height } : n) });
        },

        expand: async (sourceId, relation) => {
            const source = get().nodes.find(n => n.id === sourceId);
            if (!source || !(isPassage(source) || isImage(source)) || source.data.pending)
                return;

            // Results are a property of the DIP node, so passages key the cache by dipId: a seed's title and
            // description cards (two flow ids, one DIP node) share it. Images key it by flow id (one per slug).
            const key = `${isPassage(source) ? source.data.dipId : sourceId}:${relation}`;
            set({ picker: { sourceId, relation, key, status: "ready", notice: null } });

            const cached = get().results[key];
            if (cached) {
                if (cached.length === 1) get().choose(cached[0]);  // one result: add it, no panel
                return;
            }

            // Only update the picker if it still shows this request (the user may have opened another meanwhile).
            const stillShown = () => {
                const cur = get().picker;
                return cur?.key === key && cur.sourceId === sourceId;
            };
            const patchPicker = (p: Partial<Picker>) => { if (stillShown()) set({ picker: { ...get().picker!, ...p } }); };

            patchPicker({ status: "loading" });
            setPending(sourceId, relation);
            if (isPassage(source)) patchPassage(sourceId, { notice: null });
            try {
                const res = await fetchAction(source, relation);
                const selfId = isPassage(source) ? source.data.dipId : null;
                const results = res.results.filter(r => (r.type === "node" || r.type === "image") && r.id !== selfId);
                set({ results: { ...get().results, [key]: results } });
                if (results.length === 1 && stillShown()) {
                    get().choose(results[0]);  // one result: add it straight away, no panel
                    return;
                }
                patchPicker({
                    status: "ready",
                    notice: results.length ? null : res.meta?.fallback_error
                        ? `No ${relation} results (${res.meta.fallback_error})`
                        : `No ${relation} results for this ${isPassage(source) ? source.data.kind : "image"}.`,
                });
            } catch (e) {
                patchPicker({ status: "error", notice: `${relation} failed: ${errorText(e)}` });
            } finally {
                setPending(sourceId, null);
            }
        },

        choose: (result) => {
            const picker = get().picker;
            if (!picker) return;
            link(picker.sourceId, picker.relation, result);
            set({ picker: null });
        },

        closePicker: () => set({ picker: null }),

        sideOpen: true,
        setSideOpen: (sideOpen) => set({ sideOpen }),

        askCorpus: async (question, at) => {
            question = question.trim();
            if (!question) return;
            const root: AskNode = {
                id: `ask-${crypto.randomUUID()}`, type: "ask", selected: false,
                position: { x: at.x - NODE_WIDTH / 2, y: at.y - 60 },
                data: { question, rotation: randomRotation() },
            };
            const answer = newAnswer({ x: root.position.x, y: root.position.y + 240 },
                { status: "draft", about: null, question, selection: null });
            const edge = { ...makeEdge(root.id, answer.id, "answer", { why: question, score: 1 }), sourceHandle: "s-bottom", targetHandle: "t-top" };
            set({ nodes: [...selectOnly(get().nodes), root, answer], edges: [...get().edges, edge] });
            await get().submitAsk(answer.id, question);
        },

        openAsk: (sourceId, selection = null) => {
            const { nodes, edges } = get();
            const card = nodes.find(n => n.id === sourceId);
            if (!card || !isPassage(card)) return;
            selection = selection?.trim() || null;
            const answers = nodes.filter((m): m is AnswerNode => isAnswer(m) && edges.some(e => e.source === card.id && e.target === m.id));

            // Clicking Ask again while a draft for the same thing is still open just goes back to it.
            const draft = answers.find(a => a.data.status === "draft" && a.data.selection === selection);
            if (draft) {
                set({ nodes: selectOnly(nodes, draft.id) });
                focusOn(draft.id);
                return;
            }
            const answer = newAnswer(RELATION_STYLE.answer.place(card.position, sizeOf(card), answers.length),
                { status: "draft", about: card.data.dipId, question: "", selection });
            set({
                nodes: [...selectOnly(nodes), answer],
                edges: [...edges, makeEdge(card.id, answer.id, "answer", { why: selection ?? "Ask", score: 1 })],
            });
            focusOn(answer.id);
        },

        submitAsk: async (answerId, question) => {
            const node = get().nodes.find(n => n.id === answerId);
            question = question.trim();
            if (!node || !isAnswer(node) || node.data.status === "loading" || node.data.status === "ready" || !question) return;
            patchAnswer(answerId, { status: "loading", question, error: null });
            set({ sideOpen: false });
            try {
                const r = await postAsk(question, node.data.about, node.data.selection);
                // patchAnswer is a no-op if the node was removed while the question was out.
                patchAnswer(answerId, { status: "ready", answer: r.answer, found: r.found, sources: r.sources, model: r.meta.model });
                set({ edges: get().edges.map(e => e.target === answerId && e.data?.relation === "answer" ? { ...e, data: { ...e.data, why: question } } : e) });
            } catch (e) {
                patchAnswer(answerId, { status: "error", error: errorText(e) });
            }
        },

        updateAnswer: patchAnswer,

        addCited: (answerId, result) =>
            link(answerId, "cites", { ...result, why: `${result.why} · cited as [${result.label}]` }),

        removeNode: (id) => {
            const { nodes, edges, chosen, picker } = get();
            set({
                nodes: nodes.filter(n => n.id !== id),
                edges: edges.filter(e => e.source !== id && e.target !== id),
                chosen: Object.fromEntries(Object.entries(chosen)
                    .filter(([k]) => !k.startsWith(`${id}:`))
                    .map(([k, v]) => [k, v.filter(t => t !== id)])),
                picker: picker?.sourceId === id ? null : picker,
            });
        },

        clear: () => set({ nodes: [], edges: [], chosen: {}, picker: null }),

        loadBoard: ({ nodes, edges, chosen }) => set({ nodes, edges, chosen, picker: null, focus: null }),
    };
});
