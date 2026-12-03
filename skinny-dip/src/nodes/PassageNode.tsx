import type { NodeProps } from "@xyflow/react";

import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** A verbatim passage or a holder: the plain card. Styled by `.plain-node` in index.css. */
export function PassageNode(props: NodeProps<CardNodeType>) {
    return <Card {...props} className="plain-node" titleTag="div" layout="full" />;
}
