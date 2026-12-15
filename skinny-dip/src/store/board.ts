// Saving and loading the board: the canvas as a JSON file the user downloads, and the same JSON
// autosaved to localStorage so a reload keeps the board. A board is self-contained: every node keeps
// the copy of what it shows (card text, answers and their citations), so it opens as it was saved,
// offline too, even after the corpus has changed.
import type { Viewport } from "@xyflow/react";

import { imageFileUrl } from "../api";
import { isResults, type NodeType, type RelationEdge } from "../types";

export const BOARD_FORMAT = "skinny-dip-board";
/** Bump this when the saved shape changes, and add a step to MIGRATIONS that brings the previous version up. */
export const BOARD_VERSION = 1;

export type Board = {
    format: typeof BOARD_FORMAT,
    version: number,
    savedAt: string,
    viewport: Viewport,
    nodes: NodeType[],
    edges: RelationEdge[],
    /** The store's `chosen`: which results each move added (what a results node marks as added). */
    chosen: Record<string, string[]>,
};

/** What a board puts back on the canvas. */
export type BoardContent = Pick<Board, "viewport" | "nodes" | "edges" | "chosen">;

export class BoardError extends Error { }

/** MIGRATIONS[n] turns a version-n board into a version-(n+1) one. */
const MIGRATIONS: Record<number, (board: Record<string, unknown>) => Record<string, unknown>> = {};

const NODE_TYPES = new Set(["theme", "question", "argument", "description", "passage", "note", "image", "ask", "answer"]);

// --- save ----------------------------------------------------------------------------------

/** The board as saved: what the user made, without what was happening when they saved it
 *  (selection, drags, measured sizes, moves still being fetched or listed, answers still being asked). */
export function serialiseBoard(content: Omit<BoardContent, "viewport">, viewport: Viewport): Board {
    // Results nodes are a move in progress, not part of the board.
    const transient = new Set(content.nodes.filter(isResults).map(n => n.id));
    const nodes = content.nodes.filter(n => !transient.has(n.id)).map((n): NodeType => {
        const { selected: _s, dragging: _d, measured: _m, resizing: _r, ...rest } = n;
        const node = rest as NodeType;
        switch (node.type) {
            case "note":
            case "ask":
            case "results":   // filtered out above; here for the types
                return node;
            case "image":
                return { ...node, data: { ...node.data, pending: null } };
            case "answer":
                // An answer still being asked is saved as a draft: the question box reopens on load.
                return node.data.status === "loading"
                    ? { ...node, data: { ...node.data, status: "draft", error: null } } : node;
            default:
                return { ...node, data: { ...node.data, pending: null, notice: null } };
        }
    });
    const edges = content.edges.filter(e => !transient.has(e.target)).map(({ selected: _s, ...e }) => e);
    return {
        format: BOARD_FORMAT, version: BOARD_VERSION, savedAt: new Date().toISOString(),
        viewport, nodes, edges, chosen: content.chosen,
    };
}

/** Download the board as a .json file. */
export function downloadBoard(board: Board) {
    const stamp = board.savedAt.slice(0, 16).replace("T", "-").replace(":", "");
    const blob = new Blob([JSON.stringify(board, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `skinny-dip-board-${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- load ----------------------------------------------------------------------------------

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A board from parsed JSON, brought up to the current version and checked. Throws BoardError with a
 *  message for the user when it isn't a board this version can open. Parts that don't fit (a node of
 *  an unknown type, an edge to a missing node) are dropped rather than failing the whole board. */
export function parseBoard(json: unknown): BoardContent {
    if (!isObject(json) || json.format !== BOARD_FORMAT)
        throw new BoardError("This file is not a Skinny Dip board.");
    let board = json;
    let version = isNumber(board.version) ? board.version : 0;
    if (version > BOARD_VERSION)
        throw new BoardError("This board was saved by a newer version of Skinny Dip. Reload the page and try again.");
    while (version < BOARD_VERSION) {
        const step = MIGRATIONS[version];
        if (!step) throw new BoardError(`Boards of version ${version} can't be opened any more.`);
        board = step(board);
        version += 1;
    }
    if (!Array.isArray(board.nodes) || !Array.isArray(board.edges))
        throw new BoardError("This board file is damaged: it has no nodes or edges.");

    const nodes = (board.nodes as unknown[]).filter((n): n is NodeType =>
        isObject(n) && typeof n.id === "string" && typeof n.type === "string" && NODE_TYPES.has(n.type)
        && isObject(n.position) && isNumber(n.position.x) && isNumber(n.position.y) && isObject(n.data),
    ).map((n): NodeType => n.type === "image"
        // Picture URLs include the API address, which differs between machines: rebuilt from the slug.
        ? { ...n, selected: false, data: { ...n.data, url: imageFileUrl(n.data.slug), pending: null } }
        : { ...n, selected: false } as NodeType);
    const ids = new Set(nodes.map(n => n.id));
    const edges = (board.edges as unknown[]).filter((e): e is RelationEdge =>
        isObject(e) && typeof e.id === "string" && typeof e.source === "string" && typeof e.target === "string"
        && ids.has(e.source) && ids.has(e.target) && isObject(e.data),
    ).map(e => ({ ...e, selected: false }));
    const chosen: Record<string, string[]> = {};
    if (isObject(board.chosen)) {
        for (const [key, value] of Object.entries(board.chosen)) {
            const kept = Array.isArray(value) ? value.filter((t): t is string => typeof t === "string" && ids.has(t)) : [];
            if (kept.length && ids.has(key.split(":")[0])) chosen[key] = kept;
        }
    }
    const v = board.viewport;
    const viewport = isObject(v) && isNumber(v.x) && isNumber(v.y) && isNumber(v.zoom) && v.zoom > 0
        ? { x: v.x, y: v.y, zoom: v.zoom } : { x: 0, y: 0, zoom: 1 };
    return { viewport, nodes, edges, chosen };
}

/** A board from a file the user picked. */
export async function readBoardFile(file: File): Promise<BoardContent> {
    let json: unknown;
    try {
        json = JSON.parse(await file.text());
    } catch {
        throw new BoardError("This file is not a Skinny Dip board (it isn't JSON).");
    }
    return parseBoard(json);
}

// --- autosave ------------------------------------------------------------------------------

const AUTOSAVE_KEY = "skinny-dip:board";

/** Keep the board in localStorage. Failing (storage full or blocked) only loses the autosave, so it warns. */
export function autosave(board: Board) {
    try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(board));
    } catch (e) {
        console.warn("[board] autosave failed:", e);
    }
}

/** The autosaved board, or null when there is none or it can't be opened (the next autosave replaces it). */
function readAutosave(): BoardContent | null {
    try {
        const raw = localStorage.getItem(AUTOSAVE_KEY);
        return raw ? parseBoard(JSON.parse(raw)) : null;
    } catch (e) {
        console.warn("[board] the autosaved board could not be opened:", e);
        return null;
    }
}

/** The board the page starts with: the autosave, read once when the app loads. */
export const STARTUP_BOARD = readAutosave();
