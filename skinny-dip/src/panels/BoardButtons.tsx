import { useReactFlow } from "@xyflow/react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";

import { currentBoard } from "../lib/hooks";
import { BoardError, downloadBoard, readBoardFile } from "../store/board";
import { useGraph } from "../store/graphs";

/** How long a message about a board that couldn't be opened stays up (ms). */
const ERROR_MS = 8000;

/** Save the board as a file, and open a saved one (replacing the canvas, after asking if it isn't empty). */
export function BoardButtons() {
    const hasNodes = useGraph(s => s.nodes.length > 0);
    const loadBoard = useGraph(s => s.loadBoard);
    const { getViewport, setViewport } = useReactFlow();
    const input = useRef<HTMLInputElement>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!error) return;
        const t = window.setTimeout(() => setError(null), ERROR_MS);
        return () => window.clearTimeout(t);
    }, [error]);

    const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = "";  // picking the same file again still fires a change
        if (!file) return;
        try {
            const board = await readBoardFile(file);
            if (useGraph.getState().nodes.length > 0
                && !window.confirm("Replace the board on the canvas with the one in this file?")) return;
            loadBoard(board);
            void setViewport(board.viewport);
            setError(null);
        } catch (err) {
            setError(err instanceof BoardError ? err.message : `The board could not be opened: ${String(err)}`);
        }
    };

    return (
        <>
            {hasNodes &&
                <button className="board" onClick={() => downloadBoard(currentBoard(getViewport))}
                    data-tip="Download this board as a file">save</button>}
            <button className="board" onClick={() => input.current?.click()} data-tip="Open a board you saved">open</button>
            <input ref={input} type="file" accept=".json,application/json" hidden onChange={onFile} />
            {error && <p className="board-error" role="alert" onClick={() => setError(null)}>{error}</p>}
        </>
    );
}
