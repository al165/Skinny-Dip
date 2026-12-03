import type { NodeProps } from "@xyflow/react";
import type { CSSProperties } from "react";

import { fallbackHue } from "../lib/themeColours";
import { useGraph } from "../store/graphs";
import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** A theme as a title card (the broadest level, largest heading) in a soft glow of the theme's own hue
 *  (lib/themeColours.ts); + opens its description. Styled by `.theme-node` and `.glow` in index.css. */
export function ThemeNode(props: NodeProps<CardNodeType>) {
    const dipId = props.data.dipId;
    const hue = useGraph(s => s.themeHues[dipId]) ?? fallbackHue(dipId);
    return (
        <>
            <div className="glow nodrag" style={{ "--theme-hue": hue } as CSSProperties}></div>
            <Card {...props} className="theme-node" titleTag="h2" layout="title" />
        </>
    );
}
