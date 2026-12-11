/**
 * Document OCR case study. Sources: projects/ocr/{README,architecture,highlights}.md (portfo
 * main) and the OCR moodboard (portfo-design case-studies/moodboards/ocr.md, flow-example/).
 * Phu confirmed (2026-10-21): the README's result figures, "solo", and the promo video.
 */
import type { CaseStudyData } from "~/lib/case";

export const ocr: CaseStudyData = {
  motion: "ocr",
  hero_name: "Document OCR",
  hero_mark: "clean data out",
  hero_tag: "page → fields → Excel",
  hero_w: 5.67,
  overview: {
    problem:
      "Operators turn batches of PDFs and images into spreadsheet records by hand: read each page, type values into a workbook, check them again. Throughput is limited by page count and review time, and mistakes show up late.",
    solution:
      "A template-driven platform. An admin binds a workbook, a field schema, prompts and rules; a vision-language model reads each page into that schema, rules clean the fields, and operators correct them beside the source page and export Excel.",
    // Verbatim from projects/ocr/README.md, "## Result".
    outcome:
      "Two months after go-live: 7 templates in use. 8,000 pages processed. Average processing time about 800 ms per page. Accuracy 99.6%. About 300 hours saved.",
    metricsNote:
      "Two months after go-live. Average processing time about 800 ms per page. About 300 hours saved.",
    metrics: [
      { value: "7", label: "Templates in use" },
      { value: "8,000", label: "Pages processed" },
      { value: "99.6%", label: "Accuracy" },
    ],
  },
  video: {
    src: "/work/document-ocr/motion.mp4",
    poster: "/work/document-ocr/motion-poster.jpg",
  },
  how: {
    summary: "A document comes in as a file and leaves as a workbook.",
    stack: [
      { label: "UI", value: "Next.js", version: "16.2.10", icons: ["nextjs"] },
      { label: "API", value: "FastAPI", version: "Python 3.11", icons: ["fastapi"] },
      { label: "Database", value: "PostgreSQL", version: "15+", icons: ["postgresql"] },
      { label: "Extraction", value: "Configurable VLM or OCR + LLM" },
      { label: "Auth", value: "Microsoft Entra ID", icons: ["microsoft"] },
      { label: "Storage", value: "Local blob store" },
    ],
    autoplay: true,
    application: {
      title: "Application flow",
      flow: {
        cols: 5,
        label: "Stages a document passes through",
        keyLabel: "on a document's path",
        groups: { extract: "Extraction" },
        nodes: [
          {
            id: "input",
            title: "Input",
            sub: "files and a template",
            at: [1, 1],
            mAt: [1, 1],
            key: true,
            details: {
              does: "An operator uploads PDFs or images and chooses a template. Another system can send the same files through the API.",
              tech: ["Upload in the browser, or the API"],
              why: "People and other systems start a job the same way: files, plus the template that says what to read.",
            },
          },
          {
            id: "preprocess",
            title: "Preprocess",
            sub: "page images",
            at: [1, 2],
            mAt: [2, 1],
            key: true,
            details: {
              does: "Each file is split and rendered into page images, so the next stage has a clean page to read.",
              tech: ["Split per page, per file, or into chunks"],
              why: "The model reads images. Rendering happens before extraction, on its own queue.",
            },
          },
          {
            id: "ocr",
            title: "OCR + LLM",
            sub: "text, then fields",
            at: [1, 3],
            mAt: [3, 1],
            key: true,
            group: "extract",
            details: {
              does: "A text OCR reads the page, then a language model maps that text onto the template fields.",
              tech: ["OCR service, then an LLM"],
              why: "One of the two extraction paths. An admin can switch to it. It returns the same fields as the vision-language model.",
            },
          },
          {
            id: "vlm",
            title: "VLM",
            sub: "image to fields",
            at: [2, 3],
            mAt: [3, 2],
            key: true,
            group: "extract",
            details: {
              does: "A vision-language model reads the page image and returns the fields directly. This is the default.",
              tech: ["Vision-language model"],
              why: "The other extraction path. Same template, same fields, so the rest of the pipeline does not change.",
            },
          },
          {
            id: "post",
            title: "Post process",
            sub: "rules clean values",
            at: [1, 4],
            mAt: [4, 1],
            key: true,
            details: {
              does: "Rules clean the values the model returned. That cleaned row is what the operator reviews.",
              tech: ["Rules on the template"],
              why: "The model proposes the values. Rules make them consistent before a person checks them.",
            },
          },
          {
            id: "output",
            title: "Output",
            sub: "review and Excel",
            at: [1, 5],
            mAt: [5, 1],
            key: true,
            details: {
              does: "The operator checks the fields beside the source page and exports Excel. An API caller receives the same fields and the same workbook.",
              tech: ["Review screen and Excel export"],
              why: "The browser and the API hand over the same result.",
            },
          },
        ],
        edges: [
          ["input", "preprocess"],
          ["preprocess", "ocr"],
          ["preprocess", "vlm"],
          ["ocr", "post"],
          ["vlm", "post"],
          ["post", "output"],
        ],
      },
    },
    architectureTitle: "Architecture",
    architectureNote:
      "Two apps on PostgreSQL and a local blob store. PostgreSQL also serves as the work queue, so there is no Redis.",
    flow: {
      cols: 4,
      label: "High-level system architecture of Document OCR",
      keyLabel: "on a document's path",
      groups: { api: "FastAPI backend" },
      nodes: [
        {
          id: "web",
          title: "Web app",
          sub: "Next.js · review",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "Operators upload documents, start runs, review extracted fields beside the source page, and export Excel. Admins configure templates.",
            tech: ["Next.js, React, TypeScript", "REST API + session polling"],
            why: "Starting a run returns immediately and the UI polls for progress, so large batches never hold an HTTP request open.",
          },
        },
        {
          id: "other",
          title: "External systems",
          sub: "REST API & webhooks",
          at: [2, 1],
          mAt: [1, 2],
          details: {
            does: "Other internal systems submit files with a template slug and pull structured fields or filled workbooks without using the UI.",
            tech: ["Bearer API key or JWT", "Async webhook notifications"],
            why: "Machine callers hit the same backend and queue as the browser, with the same admission limits and output format.",
          },
        },
        {
          id: "entra",
          title: "Microsoft Entra ID",
          sub: "SSO identity",
          at: [3, 1],
          mAt: [2, 2],
          details: {
            does: "Handles optional enterprise sign-in before the backend issues its own session JWT.",
            tech: ["Microsoft Entra ID", "MSAL + backend JWT"],
            why: "Keeps one identity model for both browser users and API keys.",
          },
        },
        {
          id: "api",
          title: "API server",
          sub: "uploads & sessions",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          group: "api",
          details: {
            does: "Handles auth, template configuration, staged uploads, session creation, review updates, and Excel export.",
            tech: ["FastAPI, SQLAlchemy", "REST routes"],
            why: "Freezes each template's schema, prompts, and rules onto the session at start time so later edits never affect in-flight jobs.",
          },
        },
        {
          id: "worker",
          title: "Extraction worker",
          sub: "render, extract, rules",
          at: [2, 2],
          mAt: [3, 1],
          key: true,
          group: "api",
          details: {
            does: "Claims queued work fairly across sessions, renders pages, calls the active AI engine, and runs sandboxed post-processing rules.",
            tech: ["In-process async worker", "Sandboxed rule pool"],
            why: "Fair claiming prevents one large PDF from starving other users, while process isolation keeps bad template rules from taking down the API.",
          },
        },
        {
          id: "db",
          title: "PostgreSQL",
          sub: "state & job queue",
          at: [1, 3],
          mAt: [3, 2],
          key: true,
          details: {
            does: "Stores templates, sessions, extracted pages, and the durable work queue.",
            tech: ["PostgreSQL", "SKIP LOCKED job claiming"],
            why: "Using the database as the queue avoids running Redis while guaranteeing two instances never claim the same page.",
          },
        },
        {
          id: "blob",
          title: "Blob storage",
          sub: "uploads & page images",
          at: [1, 4],
          mAt: [4, 2],
          details: {
            does: "Stores uploaded source files, rendered review page images, and generated Excel exports.",
            tech: ["Local blob store"],
            why: "Keeps binary payloads out of PostgreSQL while serving page images directly to the review UI.",
          },
        },
        {
          id: "prov",
          title: "Model providers",
          sub: "VLM or OCR + LLM",
          at: [2, 3],
          mAt: [4, 1],
          key: true,
          details: {
            does: "External vision-language models (default) or an OCR + LLM pair that map page images to the template schema.",
            tech: ["Configurable HTTP providers"],
            why: "Both engines return the same schema, so admins can switch providers at runtime without changing templates.",
          },
        },
      ],
      edges: [
        ["web", "api"],
        ["other", "api"],
        ["web", "entra"],
        ["api", "db"],
        ["api", "blob"],
        ["db", "worker"],
        ["worker", "blob"],
        ["worker", "prov", "dotted"],
      ],
    },
  },
  dives: [
    {
      id: "template",
      title: "New document types are templates, not code changes",
      paragraphs: [
        "An admin creates a template for each kind of document. The template holds the fields to read, the instructions for the model, the rules that clean the values, and the Excel layout those values fill.",
        "Adding a document type does not require a code change. The same pipeline runs every template, so the platform grows by configuration.",
        "Each run keeps the template it started with. Editing that template later does not change a job that is already in progress.",
      ],
      point:
        "A new document type is a new template card; the same pipeline turns any of them into the Excel sheet.",
      shows: "A new document type is configuration. One pipeline serves all of them.",
      caption: "The four parts an admin sets on a template. Field names stay generic.",
    },
    {
      id: "queue",
      title: "Two queues, because extraction is the slow step",
      paragraphs: [
        "Turning a PDF into page images is quick. Waiting on the model is the bottleneck.",
        "Render and extraction each have their own queue. Render keeps using the CPU while extraction waits on the model, instead of sitting idle behind it.",
        "When several documents are in flight, extraction takes turns. A round-robin claim picks the job with the least work already running, so one long PDF cannot take every slot.",
      ],
      point:
        "Rendering never waits: pages race through their own queue and pile up for the slow model step.",
      shows: "Render stays busy, and no single document crowds out the others.",
      caption: "One queue renders pages. The other runs extraction.",
    },
    {
      id: "api",
      title: "Other systems connect through a managed API",
      paragraphs: [
        "The browser is not the only way in. Other applications can send documents and receive the workbook.",
        "API management lives in the product. An admin creates a key for each system. The key is shown once, only a hash is stored, and the key acts as the user it belongs to.",
        "A caller sends files and a template, and gets back the extracted fields and the filled Excel file. The job uses the same queues as a job started in the UI.",
      ],
      point: "The web app and an API key feed the same pipeline and get the same Excel back.",
      shows: "Integration is the same pipeline, with keys an admin can manage.",
      caption: "A key, a template, and the same workbook the UI exports.",
    },
  ],
  limits: {
    notShown: [
      "Client documents, client field lists and extracted data.",
      "Source code, internal identifiers and secrets.",
    ],
    deprecated: [
      "Legacy SSE routes (`POST /extract/pdf`, `POST /extract/pdfs`) still run the older job path for compatible clients. They aren't the browser's start path.",
    ],
    reserved: [
      "S3 storage is reserved in config and not implemented: files live in a local blob store.",
      "Preprocessing is chosen when a run starts and frozen on the session. It isn't part of the portable template file yet.",
    ],
    docsLag: [
      "Hybrid native PDF text: the code can feed a PDF's own text to the hybrid mapper for single-page units (`EXTRACTION_NATIVE_PDF_TEXT_MODE`). The README and architecture spec don't describe it yet; follow the code.",
      "The specs still carry an old runtime stamp. Behaviour on this page was checked against the backend services, not that stamp.",
    ],
    stack: [
      {
        title: "Frontend",
        rows: [
          ["Framework", "Next.js `16.2.10` (App Router)"],
          ["UI", "React `19.2.3`, TypeScript `5.9.3`"],
          ["Styling", "Tailwind CSS `4.3.3`"],
          ["Data fetching", "SWR `2.4.1`"],
          ["Auth client", "@azure/msal-browser `4.30.0` (Microsoft Entra)"],
          ["Charts and tables", "recharts, @tanstack/react-table, @xyflow/react"],
        ],
      },
      {
        title: "Backend",
        rows: [
          ["Language", "Python ≥ 3.11"],
          ["API", "FastAPI `0.136.3`, Uvicorn `0.49.0`"],
          ["ORM and migrations", "SQLAlchemy `2.0.50`, Alembic `1.18.4`"],
          ["DB drivers", "asyncpg `0.31.0`, psycopg2-binary `2.9.12`"],
          ["Database", "PostgreSQL `15+`, also the durable work queue"],
          ["Job model", "In-process durable worker, `SKIP LOCKED` work units, no Redis"],
          ["Validation and settings", "Pydantic `2.13.4`, pydantic-settings"],
          ["HTTP and auth", "httpx `0.28.1`, PyJWT `2.13.0`"],
          [
            "PDF and images",
            "pypdfium2 `5.10.1`, pdf-inspector `1.18.0`, Pillow `12.2.0`, openpyxl `3.1.5`",
          ],
          ["Inference", "A configurable VLM provider, or OCR + LLM providers (hybrid)"],
          ["File storage", "Local blob store (`IMAGE_STORE_TYPE=local`)"],
        ],
      },
    ],
    stackSource: "Versions from the project's lockfiles at the time the pack was written.",
  },
};
