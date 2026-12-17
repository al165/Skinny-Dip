import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/** The About box: a large centred card over the whole page (a portal on document.body, so it sits above
 *  the canvas and its panels). Closes on a click outside the box, on Escape, or with the × in its top-left
 *  corner; SeedsPanel's About button toggles it. Styled by `.about-*` in index.css.
 *  The copy is a placeholder until the project description and credits are written. */
export function AboutModal({ onClose }: { onClose: () => void }) {
    const closeRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        closeRef.current?.focus();
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    return createPortal(
        // mousedown, not click: a text selection dragged out of the box mustn't close it
        <div className="about-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="about-box" role="dialog" aria-modal="true" aria-labelledby="about-title">
                <button ref={closeRef} className="about-close" onClick={onClose} aria-label="Close" data-tip="Close">×</button>
                <h2 id="about-title">About Skinny Dip</h2>
                <p className="about-placeholder">
                    [Placeholder: a short description of the project — what Skinny Dip is, the research corpus behind
                    it, and how to explore it by dragging themes, questions and arguments onto the canvas.]
                </p>
                <h3>How it works</h3>
                <p className="about-placeholder">
                    [Placeholder: how the corpus was built — attributed arguments, questions and themes, the relations
                    between them — and what the moves on each card do.]
                </p>
                <h3>Credits</h3>
                <p className="about-placeholder">
                    [Placeholder: the team, contributors, the authors of the documents in the corpus, funders and
                    partners.]
                </p>
            </div>
        </div>,
        document.body,
    );
}
