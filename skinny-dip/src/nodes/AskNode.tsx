import type { NodeProps } from "@xyflow/react";

import type { AskNode as AskNodeType } from "../types";
import { Handles, RemoveButton, Rotated } from "./parts";

/** A question about the whole corpus: the seed its answer stems from. */
export function AskNode({ id, data, selected }: NodeProps<AskNodeType>) {
    return (
        <Rotated deg={data.rotation}>
            <div className={`passage-node seed kind-ask${selected ? " selected" : ""}`}>
                <Handles />
                {selected && <RemoveButton id={id} />}
                <p className="text">{data.question}</p>
            </div>
        </Rotated>
    );
}
