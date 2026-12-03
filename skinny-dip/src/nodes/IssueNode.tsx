import type { NodeProps } from "@xyflow/react";

import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** An issue as a title card, with a smaller heading than a theme's; + opens its description. Styled by `.issue-node` in index.css. */
export function IssueNode(props: NodeProps<CardNodeType>) {
    return <Card {...props} className="issue-node" titleTag="h3" layout="title" />;
}
