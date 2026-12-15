import type { NodeProps } from "@xyflow/react";
import { useMemo, type CSSProperties } from "react";

import { fallbackHue } from "../lib/themeColours";
import { useGraph } from "../store/graphs";
import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** The glow's shape: a large ellipse plus 3 smaller ones jittered around it, in `.glow::before` (which
 *  overhangs the node's glow box by 20%, so all of this stays clear of its edges), seeded by the DIP id,
 *  so each theme has its own lumpy cloud and keeps it across renders and reloads. The blobs are then
 *  shifted together so their centre of mass sits on 50% 50%, the middle of the title.
 *  Read by `.glow::before` in index.css. */
function blobVars(id: string): CSSProperties {
    let h = 2166136261;
    for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    const rand = () => (h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    // blob 1 starts centred and a fair size, so the title always sits in colour; 2-4 lump out around it
    const blobs = [{ x: 50, y: 50, w: 24 + rand() * 12, h: 24 + rand() * 12 }];
    for (let i = 2; i <= 4; i++) {
        blobs.push({ x: 30 + rand() * 32, y: 30 + rand() * 32, w: 9 + rand() * 17, h: 9 + rand() * 17 });
    }
    // A radial gradient fading linearly to nothing over a w×h ellipse puts down colour in proportion
    // to w·h, so that's each blob's mass. Shift every blob by the same amount to move the centroid to
    // the middle: the shape is unchanged, only where it sits on the title.
    const mass = blobs.reduce((s, b) => s + b.w * b.h, 0);
    const dx = 50 - blobs.reduce((s, b) => s + b.x * b.w * b.h, 0) / mass;
    const dy = 50 - blobs.reduce((s, b) => s + b.y * b.w * b.h, 0) / mass;
    const vars: Record<string, string> = {};
    blobs.forEach((b, i) => {
        vars[`--b${i + 1}x`] = `${(b.x + dx).toFixed(2)}%`;
        vars[`--b${i + 1}y`] = `${(b.y + dy).toFixed(2)}%`;
        vars[`--b${i + 1}w`] = `${b.w.toFixed(2)}%`;
        vars[`--b${i + 1}h`] = `${b.h.toFixed(2)}%`;
    });
    return vars as CSSProperties;
}

/** A theme as a title card (the broadest level, largest heading) in a soft glow of the theme's own hue
 *  (lib/themeColours.ts); + opens its description. Styled by `.theme-node` and `.glow` in index.css. */
export function ThemeNode(props: NodeProps<CardNodeType>) {
    const dipId = props.data.dipId;
    const hue = useGraph(s => s.themeHues[dipId]) ?? fallbackHue(dipId);
    const blob = useMemo(() => blobVars(dipId), [dipId]);
    return (
        <>
            <div className="glow nodrag" style={{ "--theme-hue": hue, ...blob } as CSSProperties}></div>
            <Card {...props} className="theme-node" titleTag="h2" layout="title" />
        </>
    );
}
