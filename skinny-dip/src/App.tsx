import { Controls, Panel, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, type DragEvent } from "react";

import type { Item } from "./api";
import { RelationEdge } from "./edges/RelationEdge";
import { AnswerNode } from "./nodes/AnswerNode";
import { useBoardAutosave, useCanvasCentre } from "./lib/hooks";
import { Tooltips } from "./lib/Tooltip";
import { ImageNode } from "./nodes/ImageNode";
import { NoteNode } from "./nodes/NoteNode";
import { ArgumentNode } from "./nodes/ArgumentNode";
import { DescriptionNode } from "./nodes/DescriptionNode";
import { QuestionNode } from "./nodes/QuestionNode";
import { PassageNode } from "./nodes/PassageNode";
import { ThemeNode } from "./nodes/ThemeNode";
import { AskNode } from "./nodes/AskNode";
import { BoardButtons } from "./panels/BoardButtons";
import { ResultsPanel } from "./panels/ResultsPanel";
import { SEED_DRAG_TYPE, SeedsPanel } from "./panels/SeedsPanel";
import { STARTUP_BOARD } from "./store/board";
import { useGraph } from "./store/graphs";

const nodeTypes = {
    theme: ThemeNode, question: QuestionNode, argument: ArgumentNode, description: DescriptionNode, passage: PassageNode, note: NoteNode, image: ImageNode, ask: AskNode, answer: AnswerNode,
};
const edgeTypes = { relation: RelationEdge };

/** Notes get their own drag type so the drop handler can tell them apart from seeds. */
const NOTE_DRAG_TYPE = "application/x-dip-note";

/** How long the pan to a node an action added takes (ms); none when the system asks for reduced motion. */
const FOCUS_PAN_MS = 400;

/** Centre the canvas on the node an action just added (store `focus`), keeping the zoom. A new node is
 *  measured a frame or two after it is added, so this waits for that before reading its size. */
function FocusOnAction() {
    const focus = useGraph(s => s.focus);
    const { getInternalNode, getZoom, setCenter } = useReactFlow();

    useEffect(() => {
        if (!focus) return;
        let frame = 0, tries = 0;
        const go = () => {
            const node = getInternalNode(focus.id);
            const { width, height } = node?.measured ?? {};
            if (!node || !width || !height) {
                if (++tries < 30) frame = requestAnimationFrame(go);
                return;
            }
            const { x, y } = node.internals.positionAbsolute;
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            setCenter(x + width / 2, y + height / 2, { zoom: getZoom(), duration: reduced ? 0 : FOCUS_PAN_MS });
        };
        frame = requestAnimationFrame(go);
        return () => cancelAnimationFrame(frame);
    }, [focus, getInternalNode, getZoom, setCenter]);

    return null;
}

function Canvas() {
    const loadSeeds = useGraph(s => s.loadSeeds);
    const loadThemeHues = useGraph(s => s.loadThemeHues);
    useEffect(() => { loadSeeds(); loadThemeHues(); }, [loadSeeds, loadThemeHues]);

    const nodes = useGraph(s => s.nodes);
    const edges = useGraph(s => s.edges);
    const onNodesChange = useGraph(s => s.onNodesChange);
    const onEdgesChange = useGraph(s => s.onEdgesChange);
    const addSeed = useGraph(s => s.addSeed);
    const addNote = useGraph(s => s.addNote);
    const clear = useGraph(s => s.clear);
    const setSideOpen = useGraph(s => s.setSideOpen);
    const { screenToFlowPosition } = useReactFlow();
    const onMoveEnd = useBoardAutosave();

    const onDragNoteStart = (e: DragEvent) => {
        e.dataTransfer.setData(NOTE_DRAG_TYPE, "note");
        e.dataTransfer.effectAllowed = "move";
    };

    // A click (rather than a drag) drops the note in the middle of the visible canvas.
    // The note focuses itself on mount (NoteNode).
    const canvasCentre = useCanvasCentre();
    const onClickNote = () => addNote(canvasCentre());

    const onDragOver = useCallback((e: DragEvent) => {
        const types = e.dataTransfer.types;
        if (!types.includes(SEED_DRAG_TYPE) && !types.includes(NOTE_DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
    }, []);

    const onDrop = useCallback((e: DragEvent) => {
        const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        if (e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) {
            e.preventDefault();
            addNote(position);
            return;
        }
        const raw = e.dataTransfer.getData(SEED_DRAG_TYPE);
        if (!raw) return;
        e.preventDefault();
        addSeed(JSON.parse(raw) as Item, position);
        setSideOpen(false);
    }, [addSeed, addNote, setSideOpen, screenToFlowPosition]);

    return (
        <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onMoveEnd={onMoveEnd}
            defaultViewport={STARTUP_BOARD?.viewport}
            nodesConnectable={false}
            colorMode="system"
            minZoom={0.5}
            maxZoom={5}
        >
            <FocusOnAction />
            <Controls />
            {/* <MiniMap pannable zoomable /> */}
            <SeedsPanel />
            <ResultsPanel />
            <Panel id="canvas-buttons" position="top-right">
                {nodes.length > 0 && <button className="clear" onClick={clear} data-tip="Clear the canvas">clear</button>}
                <BoardButtons />
                <a className="board" href="/graph" data-tip="The whole corpus as one graph: themes, questions, arguments and their relations">map</a>
                <button className="note" draggable onDragStart={onDragNoteStart} onClick={onClickNote} data-tip="Click or drag to add a text note">+ note</button>
            </Panel>
        </ReactFlow>
    );
}

export default function App() {
    return (
        <div id="flow-container" style={{ height: "100%", width: "100%" }}>
            <ReactFlowProvider>
                <Canvas />
            </ReactFlowProvider>
            <Tooltips openDelay={500} closeDelay={100} skipDelay={400} placement="bottom" />
        </div>
    );
}
