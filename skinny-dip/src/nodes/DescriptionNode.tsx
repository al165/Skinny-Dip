import type { NodeProps } from "@xyflow/react";

import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** The description a theme or question title card opens: everything but the title. Styled by
 *  `.description-node` in index.css. */
export function DescriptionNode(props: NodeProps<CardNodeType>) {
    return <Card {...props} className="description-node" titleTag="div" layout="description" />;
}
