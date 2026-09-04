# Interface

Vite + React 19 + TypeScript. No UI framework — the design system is three CSS files.

```bash
npm install && npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:4000`, so the browser stays on one origin and uploads
and the answer stream never hit CORS. Override with `VITE_API_PROXY_TARGET`, or point the app at
a deployed API with `VITE_API_BASE_URL`.

## The design

The conversation runs on **ink** — the palette of the CAT computer-based test console, with iris
lifted from its "marked for review" state. Retrieved excerpts always render on **paper**, because
that is what they are: printed matter from the prospectus. Marigold appears in exactly two places,
both meaning "this came from the document": citation chips, and the highlighter over your own
search terms inside an excerpt.

Type is Bricolage Grotesque (display), Instrument Sans (body), IBM Plex Mono (labels and every
number). The transcript is set like a printed Q&A rather than a chat log.

### The page rail

The signature element, down the left edge: one cell per page of the indexed prospectus, read top
to bottom like an answer sheet. A cell fills in when an answer cites that page, brightens while
that answer is the one on screen, and carries a count badge once a page has been cited more than
once. `8/12 used` at the foot says how much of the document the conversation has covered.

Citations, page tags in the answer footer, and rail cells are all the same link: activating any
one of them highlights the excerpt in the sources panel and marks the page in the rail.

## Layout

```
src/
  components/
    Answer.tsx        markdown + the rehype plugin that turns [n] into chips
    Composer.tsx      the question field
    Icons.tsx         inline SVG
    LibraryDrawer.tsx upload and manage indexed PDFs
    Opening.tsx       the empty state, with live index numbers
    PageRail.tsx      the answer sheet
    SourcePanel.tsx   paper excerpts, match meters, term highlighting
    Turn.tsx          one question and its answer
  hooks/
    useConversation.ts  transcript state, streaming, cancellation
    useWorkspace.ts     index status and document list
  lib/
    api.ts            fetch client and the SSE reader
    format.ts         display helpers
  styles/
    tokens.css        the palette, type and rhythm, with the reasoning
    base.css          reset and page defaults
    app.css           components, in the order they appear on screen
```

## Quality floor

Responsive to 375px (the rail turns on its side and scrolls); visible keyboard focus throughout;
`prefers-reduced-motion` honoured for every animation; wide tables and excerpts scroll inside
their own containers rather than the page.

| Script    | Does                    |
| --------- | ----------------------- |
| `dev`     | Vite dev server         |
| `build`   | typecheck, then bundle   |
| `preview` | serve the build         |
| `lint`    | oxlint                  |
