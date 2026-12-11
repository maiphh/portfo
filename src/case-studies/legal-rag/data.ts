/**
 * Legal RAG assistant case study. Sources: projects/chatbot-pyr/{README,architecture,highlights}.md
 * (portfo main) and the Legal RAG moodboard (portfo-design case-studies/moodboards/legal-rag.md,
 * flow-example/others/legal-rag-flow.html). No statute text, no source documents, no result figures.
 */
import type { CaseStudyData } from "~/lib/case";

export const legalRag: CaseStudyData = {
  motion: "rag",
  hero_name: "Legal RAG",
  hero_mark: "the citation",
  hero_tag: "Điều › Khoản › Điểm",
  hero_w: 2.92,
  overview: {
    problem:
      "Payroll consultants answer from Vietnamese legal documents and must cite the exact place: the document number, the Điều and the Khoản under it. A fixed-size split drops that path, so a passage can't say which article it came from. Documents aren't one shape either: a công văn often has no Điều at all, and pages break mid-article.",
    solution:
      "Ingest every document so each stored chunk carries its place in the hierarchy, then retrieve those chunks and require the answer to cite that place. Two ingest paths do the labelling: a link's HTML is split on the page's own article anchors, and an uploaded PDF is read by a vision-language model into marked-up text that a hybrid chunker labels.",
    outcomeTodo: "The pack leaves the result as a placeholder for Phu.",
  },
  how: {
    summary:
      "A Next.js client over a single FastAPI backend backed by PostgreSQL with pgvector and on-prem AI models. No queue or Redis: ingest and Q&A run directly in the backend.",
    stack: [
      { label: "API", value: "FastAPI", version: "Python 3.12", icons: ["fastapi"] },
      { label: "Frontend", value: "Next.js", version: "16.0.7", icons: ["nextjs"] },
      { label: "Vectors", value: "pgvector", version: "4096-d", icons: ["postgresql"] },
      { label: "Embeddings", value: "On-prem qwen3-embed-8b", icons: ["qwen"] },
      { label: "LLM and VLM", value: "On-prem LLM" },
      { label: "Sign-in", value: "Microsoft Entra ID", icons: ["microsoft"] },
    ],
    flow: {
      cols: 4,
      label: "High-level system architecture of Legal RAG",
      keyLabel: "on a citation's path",
      groups: { backend: "FastAPI backend" },
      nodes: [
        {
          id: "web",
          title: "Next.js client",
          sub: "chat & upload",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "Chat and document-upload screens that render grounded markdown answers with exact legal citations.",
            tech: ["Next.js, React, TypeScript"],
            why: "Keeps all retrieval and citation logic on the server; the client only exchanges the Entra token once for a backend JWT.",
          },
        },
        {
          id: "entra",
          title: "Microsoft Entra ID",
          sub: "SSO sign-in",
          at: [2, 1],
          mAt: [1, 2],
          details: {
            does: "Authenticates payroll consultants before the API issues a session JWT.",
            tech: ["Microsoft Entra ID", "MSAL"],
            why: "Integrates with existing company sign-in without maintaining a separate user directory.",
          },
        },
        {
          id: "api",
          title: "FastAPI API",
          sub: "auth, ingest, Q&A",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          group: "backend",
          details: {
            does: "Single backend process serving authentication, document ingestion, and legal Q&A endpoints.",
            tech: ["FastAPI, SQLAlchemy, asyncpg"],
            why: "Running ingest and chat in one service without Redis or a broker keeps on-prem operations small enough for one team.",
          },
        },
        {
          id: "ingest",
          title: "Ingestion pipeline",
          sub: "HTML & PDF/VLM chunking",
          at: [1, 3],
          mAt: [3, 1],
          key: true,
          group: "backend",
          details: {
            does: "Ingests legal-site HTML (split on article anchors) and uploaded PDFs/images (read page-by-page via VLM), stamping every chunk with its legal hierarchy.",
            tech: ["Anchor-based HTML chunker", "Hybrid legal chunker + repair"],
            why: "Storing the document number, Điều, and Khoản directly on each chunk ensures retrieval always knows where a passage came from.",
          },
        },
        {
          id: "qa",
          title: "Retrieval & Q&A",
          sub: "vector search & grounding",
          at: [2, 3],
          mAt: [3, 2],
          key: true,
          group: "backend",
          details: {
            does: "Embeds questions, retrieves nearest chunks (with optional cross-encoder reranking), and generates a cited answer or a fixed refusal when nothing matches.",
            tech: ["Cosine similarity top-k", "Optional BGE reranker"],
            why: "Empty retrieval returns a fixed fallback without calling the LLM, preventing hallucinated legal advice.",
          },
        },
        {
          id: "db",
          title: "PostgreSQL + pgvector",
          sub: "chunks & 4096-d vectors",
          at: [1, 4],
          mAt: [4, 1],
          key: true,
          details: {
            does: "Stores raw documents, hierarchy-labelled text chunks, and their vector embeddings in one database.",
            tech: ["PostgreSQL", "pgvector (4096-d cosine)"],
            why: "Keeping source documents and vectors in PostgreSQL avoids syncing a separate vector database.",
          },
        },
        {
          id: "llm",
          title: "On-prem AI models",
          sub: "embeddings, VLM, LLM",
          at: [2, 4],
          mAt: [4, 2],
          key: true,
          details: {
            does: "Self-hosted models serving embeddings (`qwen3-embed-8b`), VLM page transcription, chunk labelling, and grounded answers over HTTP.",
            tech: ["On-prem inference over HTTP"],
            why: "All internal questions and legal documents stay inside the company network.",
          },
        },
      ],
      edges: [
        ["web", "api"],
        ["web", "entra"],
        ["api", "ingest"],
        ["api", "qa"],
        ["ingest", "db"],
        ["ingest", "llm", "dotted"],
        ["qa", "db"],
        ["qa", "llm", "dotted"],
      ],
    },
  },
  dives: [
    {
      id: "repair",
      title: "The label survives a page break and a bad split",
      paragraphs: [
        "The coarse split prefers legal boundaries: markdown headers and the words Điều, Phụ lục and Chương come before any ordinary newline, in 4,000-character pieces.",
        "Then a regex pass repairs what it can see, before any model does: a piece that ends on a bare 'Điều N' is merged into the body that follows, a sentence cut mid-line is joined, and a lone 'Khoản 1' under 50 characters moves forward.",
        "Each block is then labelled with the previous block's level as a hint, so a block that opens with '3.' or 'c)' stays under that article. The first good document id and the longest complete title are locked, so a middle page can't wipe the citation header.",
      ],
      point:
        "When a split strands “Điều 5” at the end of a piece, a rule moves it back onto its body before any model sees it.",
      shows: "The model is never asked to fix a split that a rule can see.",
      caption:
        "Schematic of the repair rules in projects/chatbot-pyr/highlights.md. No document content.",
    },
    {
      id: "fallback",
      title: "A failed label doesn't drop the document",
      paragraphs: [
        "The labeller must return JSON only. The parser strips code fences and keeps only the brace-matched object if the model adds anything after it. Each block gets 3 attempts.",
        "After the third failure, that block is split by meaning instead (a Vietnamese bi-encoder, breaking where sentence similarity drops) rather than discarded. Any other error keeps the raw block.",
        "Last, near-duplicates are removed: a chunk that closely matches the one before it, or that is contained in it within the same Điều, is dropped and the longer one stays.",
      ],
      point:
        "A block the labeller fails on three times is split by meaning instead, so it still lands in the index.",
      shows: "Each step degrades to a simpler method instead of losing text.",
      caption:
        "Illustration of the documented fallback chain (projects/chatbot-pyr/highlights.md).",
    },
    {
      id: "refuse",
      title: "Retrieval is allowed to say nothing",
      paragraphs: [
        "The question is embedded and compared by cosine distance; there is no keyword index in this service. With rerank on, scores pass through a sigmoid and anything under the threshold is dropped.",
        "If nothing is left, the assistant never calls the model. It stores the fallback sentence, 'Xin lỗi, tôi không tìm thấy thông tin cần thiết.' ('Sorry, I couldn't find the information needed.'). With chunks, the prompt allows only the retrieved context and requires the citation line first.",
      ],
      point:
        "Every score stays under the threshold, so the answer is the fixed “not found” sentence, not a guess.",
      shows: "A miss is an explicit answer, not a fluent guess.",
      caption: "The default fallback sentence and config defaults. Settings, not results.",
    },
  ],
  limits: {
    notShown: [
      "Source documents, crawled statute text and questions people asked.",
      "Screens of the live app, source code and internal identifiers.",
      "A result figure, until one is confirmed for publication.",
    ],
    deprecated: [
      "An earlier prototype (separate ingestion and search apps, with hybrid search) isn't on the request path.",
      "A deterministic splitter that would write `[source | Điều N | Khoản M]` exists in the code, but nothing calls it.",
      "The page-scrape fallback for links exists but the link upload doesn't use it.",
    ],
    reserved: [
      "Reranking is built but off in the default config.",
      "The HTML path stops at Điều: Khoản and Điểm stay inside the article body there.",
    ],
    docsLag: [
      "Two defaults name different chat models; `POST /chat` uses the request's model, not the config row's.",
      "The config row stores temperature and top-p, but the client sends fixed low values.",
      "The client always asks for JSON, which the chunker needs; the answer prompt asks for prose. Both share it.",
      "The embedding service's own default argument is a small local model; the live singleton uses the on-prem 4096-dimension model that the column expects.",
    ],
    stack: [
      {
        title: "Backend",
        rows: [
          ["Language", "Python `3.12`"],
          ["API", "FastAPI, Uvicorn"],
          ["Database", "PostgreSQL, SQLAlchemy, asyncpg (requests), psycopg2 (sync)"],
          ["Vectors", "pgvector `Vector(4096)`, cosine distance"],
          ["LLM and VLM", "On-prem LLM, chat completions over HTTP (`httpx`)"],
          ["Embeddings", "On-prem, `qwen3-embed-8b`"],
          ["Rerank", "sentence-transformers CrossEncoder, `BAAI/bge-reranker-v2-m3`"],
          ["Files", "pypdfium2 page render, Docling, extract-msg, BeautifulSoup"],
          ["Auth", "MSAL token in, PyJWT session out (Microsoft Entra)"],
        ],
      },
      {
        title: "Frontend",
        rows: [
          ["Framework", "Next.js `16.0.7`"],
          ["UI", "React `19.2.0`, TypeScript 5, Tailwind CSS 4, Radix"],
          ["Auth", "@azure/msal-browser `^4.27`"],
          ["Answers", "react-markdown, remark-gfm"],
        ],
      },
    ],
    stackSource:
      "Versions from the project's requirements, Dockerfile and package.json when the pack was written.",
  },
};
