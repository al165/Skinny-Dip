import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Tooltips for the whole app, in place of the browser's `title` tooltips.
 *
 * Mount <Tooltips /> once. Any element with a `data-tip="…"` attribute gets a tooltip, including
 * elements inside canvas nodes (one set of listeners on the document, so nothing needs wrapping).
 * `data-tip-placement="top|bottom|left|right"` overrides the side; the tip flips to the opposite
 * side when it doesn't fit, and follows its element while the canvas pans or zooms.
 * The text is plain and keeps line breaks (`\n`). Style it with `.tooltip` in index.css.
 *
 * Shown on pointer hover (not touch) and on keyboard focus; hidden by a press, a scroll or wheel,
 * Escape, or the element going away. A `data-tip` is not an accessible name: icon-only buttons
 * also need an `aria-label`. While a tip shows, its element is `aria-describedby` it.
 */

export type TipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipOptions {
    /** ms the pointer must rest on an element before its tip shows. */
    openDelay: number,
    /** ms after the pointer leaves before the tip hides; reaching another tipped element first swaps at once. */
    closeDelay: number,
    /** ms after a tip hides during which the next one shows without the open delay (scanning a toolbar). */
    skipDelay: number,
    /** px between the element and the tip. */
    offset: number,
    /** The side used when the element doesn't say (`data-tip-placement`). */
    placement: TipPlacement,
}

export const TOOLTIP_DEFAULTS: TooltipOptions = {
    openDelay: 500,
    closeDelay: 100,
    skipDelay: 400,
    offset: 8,
    placement: "top",
};

const TIP_ID = "dip-tooltip";
/** px kept clear between the tip and the window edge. */
const EDGE = 6;
const OPPOSITE: Record<TipPlacement, TipPlacement> = { top: "bottom", bottom: "top", left: "right", right: "left" };

type Shown = { text: string, key: number, instant: boolean };

const tipOf = (t: EventTarget | null) =>
    t instanceof Element ? t.closest<HTMLElement>("[data-tip]") : null;

export function Tooltips(props: Partial<TooltipOptions>) {
    const optsRef = useRef(TOOLTIP_DEFAULTS);
    useEffect(() => { optsRef.current = { ...TOOLTIP_DEFAULTS, ...props }; });

    const tipRef = useRef<HTMLDivElement>(null);
    const [shown, setShown] = useState<Shown | null>(null);

    useEffect(() => {
        let current: HTMLElement | null = null;   // the element whose tip is showing
        let pending: HTMLElement | null = null;   // the element waiting out the open delay
        let text = "";
        let openTimer = 0, closeTimer = 0, frame = 0, key = 0;
        let lastHidden = -Infinity;
        let pressed = false;

        const show = (el: HTMLElement, instant: boolean) => {
            clearTimeout(openTimer);
            clearTimeout(closeTimer);
            pending = null;
            current?.removeAttribute("aria-describedby");
            current = el;
            el.setAttribute("aria-describedby", TIP_ID);
            text = el.dataset.tip ?? "";
            setShown({ text, key: ++key, instant });
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(follow);
        };

        /** `warm`: the next tip within skipDelay skips the open delay. Presses and scrolls aren't warm. */
        const hide = (warm = true) => {
            clearTimeout(openTimer);
            clearTimeout(closeTimer);
            pending = null;
            if (!current) return;
            current.removeAttribute("aria-describedby");
            current = null;
            cancelAnimationFrame(frame);
            lastHidden = warm ? performance.now() : -Infinity;
            setShown(null);
        };

        const enter = (el: HTMLElement) => {
            clearTimeout(closeTimer);
            if (el === current || el === pending) return;
            clearTimeout(openTimer);
            const { openDelay, skipDelay } = optsRef.current;
            if (current || performance.now() - lastHidden < skipDelay) return show(el, true);
            pending = el;
            openTimer = window.setTimeout(() => {
                pending = null;
                if (el.isConnected && el.dataset.tip && !pressed) show(el, false);
            }, openDelay);
        };

        const leave = () => {
            clearTimeout(openTimer);
            pending = null;
            if (!current) return;
            clearTimeout(closeTimer);
            closeTimer = window.setTimeout(() => hide(), optsRef.current.closeDelay);
        };

        /** Every frame while shown: hide if the element went, pick up new text, keep the tip placed. */
        const follow = () => {
            if (!current) return;
            if (!current.isConnected || !current.dataset.tip) return hide();
            if (current.dataset.tip !== text) {
                text = current.dataset.tip;
                setShown(s => s && { ...s, text });
            }
            if (tipRef.current) place(tipRef.current, current, optsRef.current);
            frame = requestAnimationFrame(follow);
        };

        // pointerover fires on entering any element, so it covers leaving a tipped one for an untipped one.
        const onOver = (e: PointerEvent) => {
            if (pressed || e.pointerType === "touch") return;
            const el = tipOf(e.target);
            if (el?.dataset.tip) enter(el);
            else leave();
        };
        const onOut = (e: PointerEvent) => { if (!e.relatedTarget) leave(); };   // left the window
        const onDown = () => { pressed = true; hide(false); };
        const onUp = () => { pressed = false; };
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") hide(false); };
        const onFocusIn = (e: FocusEvent) => {
            const el = tipOf(e.target);
            if (el?.dataset.tip && (e.target as Element).matches(":focus-visible")) enter(el);
        };
        const onFocusOut = (e: FocusEvent) => {
            if (current?.contains(e.target as Node) || pending?.contains(e.target as Node)) leave();
        };
        const onScroll = () => hide(false);

        // Capture phase: the canvas stops some events from bubbling.
        const listeners: [string, EventListener][] = [
            ["pointerover", onOver as EventListener], ["pointerout", onOut as EventListener],
            ["pointerdown", onDown], ["pointerup", onUp], ["pointercancel", onUp],
            ["keydown", onKey as EventListener], ["focusin", onFocusIn as EventListener],
            ["focusout", onFocusOut as EventListener], ["wheel", onScroll], ["scroll", onScroll],
        ];
        for (const [type, fn] of listeners) document.addEventListener(type, fn, { capture: true, passive: true });
        return () => {
            for (const [type, fn] of listeners) document.removeEventListener(type, fn, { capture: true });
            clearTimeout(openTimer);
            clearTimeout(closeTimer);
            cancelAnimationFrame(frame);
            current?.removeAttribute("aria-describedby");
        };
    }, []);

    if (!shown) return null;
    // Hidden until the first frame places it, so it never flashes at the corner.
    return createPortal(
        <div key={shown.key} ref={tipRef} id={TIP_ID} role="tooltip" className="tooltip"
            data-instant={shown.instant || undefined} style={{ visibility: "hidden" }}>
            {shown.text}
        </div>,
        document.body,
    );
}

/** Put the tip beside its element on the preferred side (flipped if only the other side fits), inside the window. */
function place(tip: HTMLElement, el: HTMLElement, opts: TooltipOptions) {
    const a = el.getBoundingClientRect();
    // offsetWidth/Height ignore the entrance animation's transform.
    const w = tip.offsetWidth, h = tip.offsetHeight, gap = opts.offset;
    const vw = window.innerWidth, vh = window.innerHeight;
    const fits: Record<TipPlacement, boolean> = {
        top: a.top - gap - h >= EDGE,
        bottom: a.bottom + gap + h <= vh - EDGE,
        left: a.left - gap - w >= EDGE,
        right: a.right + gap + w <= vw - EDGE,
    };
    const preferred = (el.dataset.tipPlacement as TipPlacement | undefined) ?? opts.placement;
    const side = fits[preferred] || !fits[OPPOSITE[preferred]] ? preferred : OPPOSITE[preferred];

    let x: number, y: number;
    if (side === "top" || side === "bottom") {
        x = a.left + a.width / 2 - w / 2;
        y = side === "top" ? a.top - gap - h : a.bottom + gap;
    } else {
        x = side === "left" ? a.left - gap - w : a.right + gap;
        y = a.top + a.height / 2 - h / 2;
    }
    x = Math.min(Math.max(x, EDGE), vw - w - EDGE);
    y = Math.min(Math.max(y, EDGE), vh - h - EDGE);

    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    tip.dataset.placement = side;
    tip.style.visibility = "visible";
}
