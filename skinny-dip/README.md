# skinny-dip (dip-args)

A canvas for walking the corpus by argument. It is a copy of `../../dip-memory/skinny-dip`,
changed to work against the dip-args API (`../dipa/api.py`). The original still serves
dip-memory, so changes here don't affect it.

```bash
# the API first: DIP_DATA_DIR=data-full uvicorn dipa.api:app --port 8001  (from ../)
DIP_API_TARGET=http://localhost:8001 npx vite --port 5174
```

Vite proxies `/api/*` to the API (`vite.config.ts`). `node_modules` is a symlink to
dip-memory's copy. Run `npx tsc -b` to type-check.

## Source layout

```
src/
  main.tsx, App.tsx    entry; the canvas, node/edge types and drop handling
  api.ts               HTTP client and the API's shapes; MOVES per kind
  types.ts             canvas node/edge types (PassageData, AnswerNode, Relation…) and type guards
  relations.ts         per-relation style: colour, label, handles, line/arrow style, placement
  store/graphs.ts      the zustand store: nodes, edges, seeds, move results and the results nodes
  store/build.ts       node and edge constructors, and the call behind each move
  nodes/               PassageNode, QuestionNode, AskNode, AnswerNode, ImageNode, NoteNode, ResultsNode
                       (+ ResultCard); parts.tsx is shared pieces (handles, tilt, remove button, moves toolbar)
  edges/               RelationEdge, FloatingConnectionLine; floating.ts places edge ends on tilted cards
  panels/              SeedsPanel (seeds + corpus question), BoardButtons
  lib/                 canvas ids (canvas.ts), text rendering (text.tsx), small UI hooks (hooks.ts)
```

## What's different from dip-memory's skinny-dip

- **Seed tabs:** Themes, Questions, Arguments, Holders, Images (`panels/SeedsPanel.tsx`). The filter
  also matches holder names.
- **Seeds:** a dropped seed is a title card; its **+** button adds a description card beside it
  (dotted edge). Both carry the same DIP node (ids `n<id>-title` / `n<id>-text`, see
  `lib/canvas.ts`), so moves and Ask work the same on either and share cached results.
- **Node kinds:** argument, question, theme, holder, passage, plus image nodes (`api.ts`). Ids are
  strings (`a…`, `i…`, `t…`, `p<n>`, `h:<slug>`; images by slug).
- **Moves per kind** (`MOVES` in `api.ts`; styles in `relations.ts`):
  - argument: Counter, Evidence, Neighbours, Zoom in/out, Shared with, Sources, Holder, Images
  - question: Zoom in/out, Neighbours, Images
  - theme: Zoom in, Neighbours, Images
  - holder: Holder
  - passage: Arguments here, Images
  - image: Arguments (the reverse search)
- **Card rendering** (`nodes/PassageNode.tsx`):
  - holder chip, coloured by holder type
  - reception lines ("rejected by the author of “…”"), linked to each document's URL
  - the quotes, in a collapsible block when selected; an unverified quote is marked ⚠
  - passages in a serif face with a dashed border, the quote that led to them highlighted
  - a small random tilt; edges meet the tilted outline (`edges/floating.ts`)
- **Results node** (`nodes/ResultsNode.tsx`): a move places it where the result will go, linked by
  the move's edge, loading, then listing the results with the holder, a verbatim style for passages,
  and image thumbnails with their credit. Picking one turns the node into it, in place (an image
  result becomes an image node); clicking away, × or Esc dismisses it. A move with exactly one
  result adds it straight away. Results nodes are never saved with the board.
- Credits on images are always shown (tooltip on the node, line in the results).

## Ask (questions to the LLM)

`panels/AskPanel.tsx`, state in `store/graphs.ts` (`ask`, `openAsk`, `submitAsk`, `askCorpus`,
`addCited`), API call `postAsk` in `api.ts` (`POST /ask`, see `../README.md`).

- **Ask about a card:** every card's toolbar has an Ask button.
- **Ask about a part of it:** a selected card's text can be selected (the text is `nodrag` while
  the card is selected); an "Ask about “…”" button appears above the card and the panel quotes
  the selection. The selection is read from `selectionchange`, only inside that card's text.
- **Ask the whole corpus:** the box at the top of the seeds panel. The question becomes an ask
  node in the middle of the screen, with its answer below it.
- **The answer** goes on the canvas as an answer node, linked from the card by an **Answer** edge
  (up and to the left). Its citation chips (`[A2]` …) add that source, linked by a **Cites** edge.
- **The panel** (same slot as the results panel; opening one closes the other): question box
  (Enter sends, Shift+Enter is a new line), then every source used, cited first; clicking one adds
  it to the canvas like a chip.
- Answers are cached on the server, so asking the same thing again is instant.

## Saving boards

`store/board.ts`, buttons in `panels/BoardButtons.tsx`, autosave hook `useBoardAutosave` in
`lib/hooks.ts`.

- **save** downloads the board as `skinny-dip-board-<date>.json`; **open** replaces the canvas
  with a saved one (asking first if the canvas isn't empty).
- **Autosave:** the same JSON goes to `localStorage` (`skinny-dip:board`) a second after any
  change or pan, and when the page closes. The page starts with it, so a reload keeps the board.
- A board is self-contained: each node keeps its copy of the card, note or answer, so it opens as
  saved, offline too. It holds nodes, edges, `chosen` and the viewport; selection, measured sizes,
  moves in progress and the results cache are left out. An answer still being asked is saved as a
  draft. Picture URLs are rebuilt from the slug, so boards move between machines.
- The file has a `version`. When the saved shape changes, bump `BOARD_VERSION` and add a step to
  `MIGRATIONS` that brings the previous version up, so older files still open.
