# RAG Doc Q&A

A document Q&A chat app built end-to-end in TypeScript. PDFs in, cited streaming answers out. Multi-turn conversations with persistent history. Built to demonstrate the standard production AI chat architecture in a single readable repo.

**Stack:** Next.js 15 (App Router) · React 19 · TypeScript · LangChain.js · HNSWLib · SQLite · local ONNX embeddings · Claude or GPT-4.

---

## Architecture

```
┌─────────────────────────────────┐
│         React UI (Next.js)      │
│  • Chat window  • Sessions list │
│  • Streaming tokens  • Sources  │
│  • PDF upload  • Document list  │
└────────────────┬────────────────┘
                 │ HTTPS  +  SSE  (server → client streaming)
                 ▼
┌─────────────────────────────────┐
│   API Gateway / Route handlers  │
│  • Auth middleware              │
│  • Request validation           │
│  • Multipart upload handling    │
└────────────────┬────────────────┘
                 │
       ┌─────────┼─────────┐
       ▼         ▼         ▼
┌──────────┐ ┌────────┐ ┌─────────────────┐
│  Chat    │ │ Doc    │ │   Chat Service  │
│  Service │ │ Store  │ │  (orchestrator) │
│          │ │ (FS)   │ │                 │
└──────────┘ └────┬───┘ └────────┬────────┘
                  │              │
                  ▼              ▼
            ┌──────────────────────────┐
            │   Ingestion Service      │
            │  • Load PDFs             │
            │  • Chunk                 │
            │  • Embed                 │
            │  • Persist vector index  │
            └────────────┬─────────────┘
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
┌──────────────┐ ┌─────────────────┐ ┌───────────────┐
│  Chat DB     │ │   RAG Pipeline  │ │ Vector Store  │
│  (SQLite)    │ │  • Retrieve     │ │ (HNSWLib)     │
│  • Sessions  │ │  • Rank (MMR)   │ │ • Embeddings  │
│  • Messages  │ │  • Format ctx   │ │ • Chunks      │
└──────────────┘ └────────┬────────┘ └───────────────┘
                          │
                          ▼
                 ┌─────────────────┐
                 │ Prompt Builder  │
                 │ • System prompt │
                 │ • History       │
                 │ • Context       │
                 │ • Citation rule │
                 └────────┬────────┘
                          │
                          ▼
                 ┌─────────────────┐
                 │      LLM        │
                 │ Claude / GPT-4  │
                 │ via LangChain   │
                 └────────┬────────┘
                          │
                          ▼
              ┌────────────────────────┐
              │ Streaming Response     │
              │ SSE: sources → tokens  │
              │      → done            │
              └────────┬───────────────┘
                       │
                       ▼
              ┌────────────────────────┐
              │ Persist to chat history│
              │ Render in chat window  │
              └────────────────────────┘
```

### Layer → file map

| Layer | File | What it does |
|---|---|---|
| **React UI** | `src/app/page.tsx` | Sidebar (sessions), chat window, streaming token rendering, source inspector |
| **Documents Panel** | `src/components/DocumentsPanel.tsx` | Drag-and-drop upload, file list, reindex progress |
| **Layout** | `src/app/layout.tsx` | Root layout, Tailwind |
| **API Gateway** | `src/app/api/chat/route.ts` | POST `/api/chat` — streaming SSE endpoint |
| | `src/app/api/chat/sessions/route.ts` | GET/POST `/api/chat/sessions` |
| | `src/app/api/chat/sessions/[id]/route.ts` | GET/PATCH/DELETE single session |
| | `src/app/api/documents/route.ts` | GET (list) / POST (upload PDFs) |
| | `src/app/api/documents/[filename]/route.ts` | DELETE single PDF |
| | `src/app/api/documents/reindex/route.ts` | POST — SSE-streamed reindex with progress |
| | `src/app/api/ask/route.ts` | POST `/api/ask` — non-streaming (used by CLI) |
| | `src/app/api/health/route.ts` | GET `/api/health` — index status |
| **Auth middleware** | `src/middleware/auth.ts` | Stub now, MSAL/Auth0 plug-in point |
| **Chat Service** | `src/lib/services/chat-service.ts` | `chat()` and `chatStream()` — orchestrator |
| **Ingest Service** | `src/lib/services/ingest-service.ts` | PDF → chunks → embeddings → index (shared by CLI + API) |
| **Prompt Builder** | `src/lib/prompts.ts` | System prompt, history placeholder, context formatter |
| **RAG Pipeline** | `src/lib/rag.ts` | `retrieve()` — similarity / MMR |
| **Vector Store** | `src/lib/vectorstore.ts` | HNSWLib build/load |
| **Embeddings** | `src/lib/embeddings.ts` | Local MiniLM via ONNX |
| **LLM Factory** | `src/lib/llm.ts` | Claude/OpenAI selection |
| **Chat DB** | `src/lib/db/client.ts` | SQLite — sessions + messages |
| **Config** | `src/lib/config.ts` | All tunable constants |
| **Ingestion CLI** | `scripts/ingest.ts` | Thin wrapper over ingest service |
| **Q&A CLI** | `scripts/ask.ts` | Terminal Q&A |

### Production swap-out table

Every layer is a small file with a clear contract. Here's what you'd swap going to production, and where:

| Layer | This repo | Production option |
|---|---|---|
| Auth | Stubbed in `middleware/auth.ts` | MSAL (EPAM-style), Auth0, NextAuth, custom JWT |
| Chat DB | SQLite via better-sqlite3 | Postgres, Azure Cosmos DB, DynamoDB |
| Vector store | HNSWLib (in-process file) | Pinecone, Azure AI Search, Qdrant, pgvector |
| Embeddings | Local MiniLM (CPU, ONNX) | OpenAI `text-embedding-3-small`, Cohere, Azure OpenAI |
| Document storage | Local `data/pdfs/` | S3, Azure Blob Storage |
| LLM | Claude Sonnet / GPT-4 via LangChain | same — or Gemini, Bedrock, Azure OpenAI |
| Streaming transport | SSE (server-sent events) | SSE (default) or WebSocket if bidirectional needed |
| Deployment | `next dev` | Vercel, Azure App Service, Docker on K8s |

---

## Why SSE instead of WebSocket

The diagram you might draw on a whiteboard often shows "WebSocket" as the streaming transport. In practice, every major LLM streaming UI today — OpenAI's API, Anthropic's API, ChatGPT, Claude.ai — uses **Server-Sent Events (SSE)**. The reason:

- LLM token streaming is **one-way** (server → client). You don't need bidirectional comms for tokens.
- SSE rides on a standard HTTP response, works through corporate proxies, and needs zero custom server setup in Next.js — just `return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' }})`.
- WebSocket in Next.js App Router needs a custom Node server (out of the box, Next runs on edge/serverless functions that don't hold a socket open).

I chose SSE for those reasons. The `chatStream()` function in `chat-service.ts` is transport-agnostic — it yields events. If you ever need WebSocket (e.g. for live collaboration, server-pushed notifications, mid-stream user input), the swap is one file: a WebSocket handler that pipes the same generator.

---

## Quickstart

```bash
git clone <this-repo> && cd rag-doc-qa
npm install

cp .env.example .env
# add your ANTHROPIC_API_KEY (and/or OPENAI_API_KEY) to .env

npm run dev
# → open http://localhost:3000
# → drag PDFs into the sidebar upload zone; reindex runs automatically
```

Or seed the index from the terminal first, then start the UI:

```bash
# Drop PDFs into data/pdfs/ and build the index
npm run ingest
npm run dev
```

Or use the CLI alone:

```bash
npm run ask -- "What does the document say about X?"
npm run ask -- "..." --k 6 --mmr
```

> First reindex downloads the embedding model (~80MB) into `~/.cache/`. Subsequent runs are offline.

---

## Document upload

The sidebar has a drop zone for PDFs. Drag files in or click to browse. The flow:

1. **POST `/api/documents`** — multipart upload. Each file is validated (extension, size ≤ 25MB, magic bytes start with `%PDF-`) and saved to `data/pdfs/`. Invalid files are rejected per-file; the rest still go through.
2. **Auto-reindex** — on a successful upload the UI immediately kicks off **POST `/api/documents/reindex`**, which streams progress back via SSE (`loading` → `chunking` → `embedding` → `done`).
3. **Delete** — `DELETE /api/documents/[filename]` removes a PDF. The UI marks the index as stale; click the "Index is stale" banner or "Reindex" link to rebuild.

**Reindex strategy: full rebuild.** Every reindex wipes `data/index/` and re-embeds everything. Simple, correct, fine for demo-scale corpora. The upgrade path for larger corpora is incremental indexing — track which files are already embedded by content hash, append only new ones via HNSWLib's `addDocuments()`. Noted in the "next steps" section.

**One pipeline, two callers.** The CLI script and the API route both call `ingest()` in `src/lib/services/ingest-service.ts`. No duplication: change the chunking strategy in one place, both code paths pick it up.

---

## Chunking strategy

`RecursiveCharacterTextSplitter` with `chunkSize: 1000` and `chunkOverlap: 150`.

**Why recursive over fixed-size:** the splitter walks down a hierarchy of separators (`\n\n`, `\n`, `. `, ` `, `""`) and only falls to a smaller delimiter when the previous one yields a chunk that's still too large. In practice this keeps paragraphs and sentences intact most of the time — a fixed character window would cut mid-sentence and degrade retrieval quality, especially for narrative or argumentative text where context within a sentence matters.

**Why 1000 / 150:**
- 1000 chars ≈ 200 tokens — small enough that a single chunk is one focused idea, large enough to carry context (a definition + its example, a question + its answer).
- 150-char overlap (~15%) protects against the case where a key sentence straddles a chunk boundary. Without overlap, the chunk containing "this" might lose what "this" refers to.
- MiniLM has a 512-token input limit; 1000 chars leaves comfortable headroom.

**Trade-offs I'd revisit for different corpora:**
- **Code or structured docs (tables, lists):** smaller chunks (300–500), no overlap, custom separators
- **Long-form narrative (books, transcripts):** larger chunks (1500–2000) so one retrieval brings back a full scene
- **Mixed corpus:** parent-document retrieval — embed small chunks for precision, return the larger parent to the LLM for context

Chunking config lives in `src/lib/config.ts` — one place to tune.

### A wrinkle specific to PDF loading in JS

`pdf-parse` returns the whole PDF as one string, unlike Python's `PyPDFLoader` which yields one Document per page. I split on the form-feed character (`\f`) that most PDFs use as a page separator. If a PDF doesn't include them, the file collapses to one logical page and citations lose page-level granularity — chunking and retrieval still work. For higher-fidelity page tracking you'd swap to `pdfjs-dist` or `unpdf`; I left `pdf-parse` for simplicity.

---

## Retrieval choices

**Top-k similarity search with `k=4`.** Cosine similarity over normalized 384-dim MiniLM embeddings. Four chunks is enough to triangulate an answer from multiple sources without blowing the context window or burying the LLM in irrelevant content.

**MMR available via a UI toggle / `--mmr` CLI flag.** Maximal Marginal Relevance trades a little relevance for diversity. Useful when top-k chunks are near-duplicates — common with technical docs full of repeated boilerplate. Off by default because plain similarity is faster and good enough for most queries.

**Why MiniLM embeddings, locally:** `Xenova/all-MiniLM-L6-v2` is the ONNX-quantized version of `all-MiniLM-L6-v2`. Runs on CPU via `@xenova/transformers`, no API key, no rate limits, no per-token cost. Quality is within a few points of OpenAI's `text-embedding-3-small` on standard retrieval benchmarks. To swap to OpenAI embeddings, replace the export in `src/lib/embeddings.ts`.

**Why HNSWLib over Chroma/Pinecone/Qdrant:** HNSW is the algorithm the others use under the hood. For a single-user demo, `hnswlib-node` gives you the same search behavior in a single npm dependency, persists to a file, and avoids running a separate process. For production with concurrent writes, multi-tenancy, or filtering by metadata I'd switch — likely to Azure AI Search (if Azure-heavy) or pgvector (if there's already a Postgres).

**What I'm explicitly not doing (and why):**
- **No reranker.** A cross-encoder reranker (e.g. `bge-reranker`) would meaningfully boost precision but adds a second model and noticeable latency. Worth adding when you can measure it against an eval set; not worth it for a demo.
- **No hybrid search (BM25 + dense).** Dense retrieval handles paraphrased questions well, which is BM25's common failure mode. Hybrid wins on queries with rare proper nouns or exact identifiers — clear next step if the corpus has lots of those.
- **No query rewriting.** HyDE or multi-query expansion can help on vague follow-ups, but double latency and cost. Add when eval shows recall is the bottleneck.

---

## Chat history & session management

Stored in SQLite (`data/chat.db`). Two tables:

```sql
sessions (id, title, created_at, updated_at)
messages (id, session_id, role, content, sources_json, created_at)
```

- Each session is a chat thread. The sidebar lists them sorted by `updated_at`.
- Each user → assistant turn writes two rows.
- The assistant row stores its citation sources as a JSON blob alongside the answer, so reloading a session re-renders the source inspector accurately.
- `chat-service.ts` caps history at `MAX_HISTORY_MESSAGES` (default 10) when building the prompt to keep the context window bounded. A production version would summarize older turns instead of dropping them.

`better-sqlite3` chosen because it's synchronous, fast, single-file, zero-ops. For multi-user production, swap `lib/db/client.ts` for a Postgres or Cosmos client behind the same exported functions.

---

## Authentication

The middleware in `src/middleware/auth.ts` is a stub that returns a hard-coded local dev user. The contract is:

```ts
const user = await requireUser(req);
if (user instanceof NextResponse) return user;   // 401 / 403 short-circuit
// ... typed user available for the rest of the handler
```

To wire MSAL (matching the EPAM chatbot pattern):

1. Read `Authorization: Bearer <token>` from `req.headers`
2. Validate against the tenant's JWKS endpoint (`jose` or `@azure/msal-node`)
3. Resolve user from token claims (`oid`, `preferred_username`)
4. On invalid/missing, return 401

To enforce per-user data isolation, add a `user_id` column to `sessions` and pass `user.id` from the route handlers into the chat service. Filter all session queries by `user_id`.

---

## Streaming protocol

The `/api/chat` endpoint returns `Content-Type: text/event-stream`. Each frame is `data: <json>\n\n`. Three event types:

```jsonc
{ "type": "sources", "sources": [{"source": "x.pdf", "page": 3, "content": "..."}] }
{ "type": "token",   "text": "Hello" }                  // emitted many times
{ "type": "done",    "userMessageId": "...", "assistantMessageId": "..." }
```

The client parses SSE manually (about 20 lines in `page.tsx`) — no extra dep. The sources event arrives first so the UI can render the source panel while tokens are still arriving.

---

## Prompting

Three jobs in the system prompt (`src/lib/prompts.ts`):
1. Anchor the model to retrieved context ("Use ONLY the context below")
2. Force citations (`[Source: filename, page N]`) so claims stay traceable
3. Provide an explicit "I don't know" escape hatch to suppress hallucination when retrieval misses

The prompt template includes a `MessagesPlaceholder` for conversation history, so the LLM sees prior turns when resolving follow-up references ("the previous one", "what about X instead").

---

## What I'd add next

In order of impact:

1. **Eval harness** — a small set of question/expected-answer pairs and a script that scores precision@k and answer faithfulness. Without this, every other "improvement" is vibes.
2. **PDF viewer pane** with clickable jump-to-page from citations (uses `react-pdf`).
3. **Reranker** — once eval is in place, add `bge-reranker` and measure the lift.
4. **History summarization** — replace the simple `slice(-10)` history cap with a rolling summary so long conversations don't lose early context.
5. **Real auth** — swap the middleware stub for MSAL.
6. **Per-user data isolation** — `user_id` column on sessions, scoped queries.
7. **Background ingest endpoint** — upload PDFs through the UI instead of dropping into `data/pdfs/`.

---

## License

MIT.
