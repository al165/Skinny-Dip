import type { NodeProps } from "@xyflow/react";

import type { PassageNode as CardNodeType } from "../types";
import { Card } from "./Card";

/** A question as a title card, with a smaller heading than a theme's; + opens its description. Styled by `.question-node` in index.css. */
export function QuestionNode(props: NodeProps<CardNodeType>) {
    return <Card {...props} className="question-node" titleTag="h3" layout="title" />;
}
