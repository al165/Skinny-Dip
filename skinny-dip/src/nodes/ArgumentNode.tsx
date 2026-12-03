import type { NodeProps } from "@xyflow/react";

import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** An argument as one full card (holder, title, text, reception, quotes, source), in the plain card style;
 *  no separate description card. Styled by `.argument-node` in index.css. */
export function ArgumentNode(props: NodeProps<CardNodeType>) {
    return <Card {...props} className="argument-node" titleTag="div" layout="full" />;
}
