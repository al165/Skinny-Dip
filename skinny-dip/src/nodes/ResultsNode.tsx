import type { NodeProps } from "@xyflow/react";
import { useCallback } from "react";

import { apiUrl } from "../api";
import { resultFlowId } from "../lib/canvas";
import { useEscape } from "../lib/hooks";
import { accent, RELATION_STYLE } from "../relations";
import { useGraph } from "../store/graphs";
import { isImage, isPassage, type ResultsNode as ResultsNodeType } from "../types";
import { Handles } from "./parts";
import { ResultCard } from "./ResultCard";

/** The results of a move, listed on the canvas where the chosen one will go: picking one turns this node into
 *  it, in place (store `choose`). Clicking away, × or Esc dismisses it; the store removes a results node as soon
 *  as it isn't selected. Like an answer node's question box, it's there from the click, loading. */
export function ResultsNode({ id, data }: NodeProps<ResultsNodeType>) {
    const results = useGraph(s => s.results[data.key]);
    const source = useGraph(s => s.nodes.find(n => n.id === data.sourceId));
    const nodes = useGraph(s => s.nodes);
    const linkedIds = useGraph(s => s.chosen[`${data.sourceId}:${data.relation}`]);
    const choose = useGraph(s => s.choose);
    const removeNode = useGraph(s => s.removeNode);
    const close = useCallback(() => removeNode(id), [removeNode, id]);
    useEscape(true, close);

    const style = RELATION_STYLE[data.relation];
    const onCanvas = new Set(nodes.map(n => n.id));
    const linked = new Set(linkedIds ?? []);
    const shown = data.status === "ready" ? results ?? [] : [];

    return (
        <div className="passage-node results-node selected" style={accent(style.colour)}>
            <Handles />
            <div className="results-title">
                <span className="relation">{style.label}</span>
                <button className="close nodrag" data-tip="Close (Esc)" aria-label="Close" onClick={close}>×</button>
            </div>
            {source && (isPassage(source) || isImage(source)) &&
                <div className="results-source" data-tip={isPassage(source) ? source.data.text : source.data.description}>of {source.data.title}</div>}
            <div className="count">
                {data.status === "loading" && "Loading…"}
                {data.notice && <span className="error">{data.notice}</span>}
                {shown.length > 0 && `${shown.length} results · pick one to place it here`}
            </div>
            {shown.length > 0 &&
                <div className="result-list nodrag nowheel">
                    {shown.map(r => {
                        const rid = resultFlowId(r);
                        const state = linked.has(rid) ? "linked" : onCanvas.has(rid) ? "on-canvas" : "";
                        const image = r.type === "image";
                        return (
                            <ResultCard key={r.id} result={r} onClick={() => choose(id, r)}
                                className={`${state}${image ? " result-image" : ""}`}
                                state={<>{state === "linked" ? "added" : state === "on-canvas" ? "on canvas" : ""} {r.score.toFixed(2)}</>}
                                thumb={image && r.url && <img className="result-thumb" src={apiUrl(r.url)} alt={r.title} loading="lazy" />}
                                credit={image && r.credit && <div className="result-credit">© {r.credit}{r.license ? ` · ${r.license}` : ""}</div>}
                            />
                        );
                    })}
                </div>}
        </div>
    );
}
