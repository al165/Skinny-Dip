import { BaseEdge, getBezierPath, useInternalNode, type EdgeProps, Position } from "@xyflow/react";

//import { RELATION_STYLE } from "../relations";
import type { Relation, RelationEdge as RelationEdgeType } from "../types";
import { customBezierEdge, getEdgeParams } from "./floating";

/** Relation icons: src/assets/relations/<relation>.png. A relation without a file gets no icon. */
const ICONS: Partial<Record<Relation, string>> = Object.fromEntries(
    Object.entries(import.meta.glob<string>("../assets/relations/*_mono.png", { eager: true, query: "?url", import: "default" }))
        .map(([path, url]) => [path.split("/").pop()!.replace(/\_mono.png$/, ""), url]),
);

/** The box an icon is fitted into (keeping its shape), in canvas px; how far its centre sits out from
 *  where the edge leaves the source card; and the gap between the box and the line beside it. */
const ICON_W = 48;
const ICON_H = 34;
const ICON_OFFSET = 40;
const ICON_GAP = 4;

const OUTWARD: Record<Position, [number, number]> = {
    [Position.Left]: [-1, 0], [Position.Right]: [1, 0], [Position.Top]: [0, -1], [Position.Bottom]: [0, 1],
};

/** A floating edge (it joins the nearest points of the two tilted cards) with its relation's label. */
export function RelationEdge({ id, source, target, markerEnd, style, data }: EdgeProps<RelationEdgeType>) {
    const sourceNode = useInternalNode(source);
    const targetNode = useInternalNode(target);
    if (!sourceNode || !targetNode) return null;

    const { sx, sy, tx, ty, sourcePos, targetPos } = getEdgeParams(sourceNode, targetNode);

    const isHorizontal = (p: Position) => p === Position.Left || p === Position.Right;
    const perpendicular = isHorizontal(sourcePos) !== isHorizontal(targetPos);

    const [path] = perpendicular ? getBezierPath({
        sourceX: sx, sourceY: sy, sourcePosition: sourcePos,
        targetX: tx, targetY: ty, targetPosition: targetPos,
    }) : customBezierEdge({
        sourceX: sx, sourceY: sy, sourcePosition: sourcePos,
        targetX: tx, targetY: ty, targetPosition: targetPos,
    });

    // The edge leaves the card straight out from its side. The icon goes ICON_OFFSET along that line and
    // beside it: above a line leaving left or right, to the right of one leaving top or bottom.
    const icon = data && ICONS[data.relation];
    const [dx, dy] = OUTWARD[sourcePos];
    const [ax, ay] = dx !== 0 ? [0, -(ICON_H / 2 + ICON_GAP)] : [ICON_W / 2 + ICON_GAP, 0];
    const ix = sx + dx * ICON_OFFSET + ax, iy = sy + dy * ICON_OFFSET + ay;

    // const relation = data ? RELATION_STYLE[data.relation] : null;

    return (
        <>
            <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
            {icon &&
                <g transform={`translate(${ix} ${iy}) rotate(${data.icon.rotation}) scale(${data.icon.scale})`}>
                    <image className="edge-icon" href={icon} x={-ICON_W / 2} y={-ICON_H / 2}
                        width={ICON_W} height={ICON_H} preserveAspectRatio="xMidYMid meet" />
                </g>}
            {/* {relation?.label && */}
            {/*     <EdgeLabelRenderer> */}
            {/*         <div className="edge-label nodrag nopan" title={`${data?.why ?? ""} · score ${data?.score ?? ""}`} */}
            {/*             style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`, background: relation.colour }}> */}
            {/*             {relation.label} */}
            {/*         </div> */}
            {/*     </EdgeLabelRenderer>} */}
        </>
    );
}
