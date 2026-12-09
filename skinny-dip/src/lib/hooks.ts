// Small UI hooks and handlers shared by the panels.
import { useReactFlow } from "@xyflow/react";
import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";

import { autosave, serialiseBoard } from "../store/board";
import { useGraph } from "../store/graphs";

/** Call `onEscape` when Escape is pressed, while `active`. */
export function useEscape(active: boolean, onEscape: () => void) {
    useEffect(() => {
        if (!active) return;
        const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onEscape(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [active, onEscape]);
}

/** Where a corpus ask node goes: the middle of the screen, a third of the way down, in flow coordinates. */
export function useAskSpot() {
    const { screenToFlowPosition } = useReactFlow();
    return () => screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 3 });
}

/** The middle of the visible canvas, in flow coordinates: where a clicked (not dragged) note or seed goes. */
export function useCanvasCentre() {
    const { screenToFlowPosition } = useReactFlow();
    return () => {
        const r = document.getElementById("flow-container")!.getBoundingClientRect();
        return screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    };
}

/** A textarea keydown handler: Enter sends, Shift+Enter adds a line. */
export const sendOnEnter = (send: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send();
    }
};

/** How long the board has to be still before it is autosaved (ms). */
const AUTOSAVE_DELAY_MS = 1000;

/** The board as it is now: the store's nodes, edges and chosen moves, and the canvas viewport. */
export function currentBoard(getViewport: () => { x: number, y: number, zoom: number }) {
    const { nodes, edges, chosen } = useGraph.getState();
    return serialiseBoard({ nodes, edges, chosen }, getViewport());
}

/** Autosave the board to localStorage a moment after it changes, and when the page is closed. Returns a
 *  function to call when the viewport moves (pass it to ReactFlow's onMoveEnd), which the store doesn't see. */
export function useBoardAutosave() {
    const { getViewport } = useReactFlow();
    const timer = useRef<number | null>(null);

    const save = useCallback(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        autosave(currentBoard(getViewport));
    }, [getViewport]);

    const schedule = useCallback(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(save, AUTOSAVE_DELAY_MS);
    }, [save]);

    useEffect(() => {
        const unsubscribe = useGraph.subscribe((s, prev) => {
            if (s.nodes !== prev.nodes || s.edges !== prev.edges || s.chosen !== prev.chosen) schedule();
        });
        const flush = () => { if (timer.current !== null) save(); };
        window.addEventListener("pagehide", flush);
        return () => {
            unsubscribe();
            window.removeEventListener("pagehide", flush);
            flush();
        };
    }, [save, schedule]);

    return schedule;
}
