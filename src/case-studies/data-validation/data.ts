/**
 * DVP · payroll data validation case study. Sources: projects/dvp/{README,architecture,highlights}.md
 * (portfo main) and the DVP moodboard (portfo-design case-studies/moodboards/dvp.md,
 * flow-example/others/dvp-flow.html). No client rules or payroll data; no result figures (the
 * promo's on-screen numbers are not results). The promo video is approved (Phu, 2026-10-22).
 */
import type { CaseStudyData } from "~/lib/case";

export const dvp: CaseStudyData = {
  motion: "dvp",
  hero_name: "DVP",
  hero_mark: "turned into code",
  hero_tag: "client rule → code",
  hero_w: 2.42,
  overview: {
    problem:
      "In HR outsourcing payroll, every employer client has its own calculation and validation rules and its own Excel or PDF layouts for a pay month. The manual path: someone reads the client's rules, rebuilds or checks the month's sheets by hand, and catches mismatches after the fact.",
    solution:
      "Operators upload a config workbook with the client's rules in plain language, plus sample inputs and templates. Init reads the workbook layout and has a model translate each rule into sandboxed Python, stored on the client. Every later month reuses that compiled state on new files: calculate, validate, or both, returning output Excel and a validation report.",
    outcomeTodo: "The pack leaves the result as a placeholder for Phu.",
  },
  // Approved by Phu (2026-10-22); on through flags.CASE_VIDEOS.
  video: {
    src: "/work/data-validation/motion.mp4",
    poster: "/work/data-validation/motion-poster.jpg",
  },
  how: {
    summary: "A client is taught once. Every later pay month reuses what was learned.",
    autoplay: true,
    application: {
      title: "Application flow",
      flow: {
        cols: 5,
        label: "Teaching a client once, then running each pay month",
        keyLabel: "on a pay month",
        groups: { once: "Once per client", month: "Each pay month" },
        nodes: [
          {
            id: "rules",
            title: "Input + rules",
            sub: "the client's workbook",
            at: [1, 1],
            mAt: [1, 1],
            key: true,
            group: "once",
            details: {
              does: "Operators upload the client's rules in plain language, with sample files and the Excel templates.",
              tech: ["Config workbook"],
              why: "A new client is a workbook, not a code change.",
            },
          },
          {
            id: "init",
            title: "Initialize client",
            sub: "learn the layout",
            at: [1, 2],
            mAt: [2, 1],
            key: true,
            group: "once",
            details: {
              does: "The platform reads that workbook, learns each sheet's structure, and translates every rule into code.",
              tech: ["Layout reading and the code translator"],
              why: "This runs when the client is set up, and again when the rules change. A pay month does not repeat it.",
            },
          },
          {
            id: "stored",
            title: "Structure + code",
            sub: "saved on the client",
            at: [1, 3],
            mAt: [3, 1],
            key: true,
            group: "once",
            details: {
              does: "The sheet structure and the translated rules are stored on the client.",
              tech: ["Saved client state"],
              why: "Later months reuse this. A fix during one month does not rewrite it.",
            },
          },
          {
            id: "month",
            title: "Input + structure + code",
            sub: "every pay month",
            at: [2, 2],
            mAt: [1, 2],
            key: true,
            group: "month",
            details: {
              does: "Each pay month starts from new files plus the structure and code already stored for that client.",
              tech: ["The month's files and the saved client"],
              why: "The same client state runs every month. Only the files change.",
            },
          },
          {
            id: "extract",
            title: "Extract",
            sub: "read the files",
            at: [2, 3],
            mAt: [2, 2],
            key: true,
            group: "month",
            details: {
              does: "The month's files are read into rows, using the structure learned when the client was initialized.",
              tech: ["Workbook and PDF extraction"],
              why: "The layout is already known, so this step reads the files instead of learning them again.",
            },
          },
          {
            id: "process",
            title: "Process",
            sub: "run the rules",
            at: [2, 4],
            mAt: [3, 2],
            key: true,
            group: "month",
            details: {
              does: "The stored code runs on every row. A month can calculate, validate, or both.",
              tech: ["Sandboxed Python"],
              why: "The same functions run every month, so a pay month is repeatable.",
            },
          },
          {
            id: "output",
            title: "Output",
            sub: "Excel and a report",
            at: [2, 5],
            mAt: [4, 2],
            key: true,
            group: "month",
            details: {
              does: "Results land on the client's Excel template, with a validation report. The next month starts again from the stored structure and code.",
              tech: ["Output Excel and a validation report"],
              why: "Operators get the file they would have built by hand, plus where it disagrees with the rules.",
            },
          },
        ],
        edges: [
          ["rules", "init"],
          ["init", "stored"],
          ["stored", "month"],
          ["month", "extract"],
          ["extract", "process"],
          ["process", "output"],
          ["output", "month", "dashed"],
        ],
      },
    },
    architectureTitle: "Architecture",
    architectureNote:
      "A Next.js app over a FastAPI backend, PostgreSQL, and an on-prem LLM. The LLM is only called at client setup to compile rules into Python; monthly payroll runs execute deterministically in isolated worker processes.",
    stack: [
      { label: "API", value: "FastAPI", version: "/api/v2", icons: ["fastapi"] },
      { label: "Frontend", value: "Next.js", version: "16.1.5", icons: ["nextjs"] },
      { label: "Database", value: "PostgreSQL", icons: ["postgresql"] },
      { label: "Rules", value: "Generated Python, sandboxed", icons: ["python"] },
      { label: "LLM", value: "On-prem, over HTTP" },
      { label: "Sign-in", value: "Microsoft Entra ID", icons: ["microsoft"] },
    ],
    flow: {
      cols: 4,
      label: "High-level system architecture of DVP",
      keyLabel: "on a payroll run",
      groups: { backend: "FastAPI backend" },
      nodes: [
        {
          id: "web",
          title: "Next.js web app",
          sub: "setup & monthly runs",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "Operators onboard clients with config workbooks, preflight monthly files, monitor runs, and download output packages.",
            tech: ["Next.js, React, TypeScript"],
            why: "Separates one-time client setup from repeatable monthly execution behind one operator interface.",
          },
        },
        {
          id: "entra",
          title: "Microsoft Entra ID",
          sub: "SSO sign-in",
          at: [2, 1],
          mAt: [1, 2],
          details: {
            does: "Authenticates enterprise operators before requests reach the backend API.",
            tech: ["Microsoft Entra ID"],
            why: "Reuses corporate identity so payroll access stays managed centrally.",
          },
        },
        {
          id: "api",
          title: "FastAPI API",
          sub: "clients, runs, exports",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          group: "backend",
          details: {
            does: "Handles client lifecycle, input preflight checks, run orchestration, cancellation, and zip report downloads.",
            tech: ["FastAPI, SQLAlchemy"],
            why: "Keeps HTTP handling responsive by delegating heavy payroll processing to isolated child processes.",
          },
        },
        {
          id: "compiler",
          title: "Rule compiler",
          sub: "layout & rules → Python",
          at: [1, 3],
          mAt: [3, 1],
          key: true,
          group: "backend",
          details: {
            does: "Parses config workbooks, infers sheet/PDF layouts, translates plain-language rules into Python functions, and dry-runs them on sample data.",
            tech: ["Document parsers", "Prompt contract + repair loop"],
            why: "Runs only on client onboarding or rule updates; failed rules degrade to stubs so the rest of the batch still compiles.",
          },
        },
        {
          id: "sandbox",
          title: "Sandbox workers",
          sub: "isolated monthly runs",
          at: [2, 3],
          mAt: [3, 2],
          key: true,
          group: "backend",
          details: {
            does: "Extracts monthly payroll files using the saved layout, executes compiled Python rules in a restricted sandbox, and writes the output Excel and validation report.",
            tech: ["Spawned Python process pool", "Restricted execution sandbox"],
            why: "No LLM is called during monthly runs, making payroll verdicts deterministic, fast, and isolated from the API process.",
          },
        },
        {
          id: "llm",
          title: "On-prem LLM",
          sub: "compile-time only",
          at: [1, 4],
          mAt: [4, 1],
          details: {
            does: "Reads complex layouts and translates plain-language rules into Python code during client setup.",
            tech: ["On-prem LLM over HTTP", "LangSmith tracing"],
            why: "The model writes verifiable code once instead of judging payroll rows at runtime, keeping sensitive data on-prem.",
          },
        },
        {
          id: "storage",
          title: "PostgreSQL & storage",
          sub: "snapshots, rules, reports",
          at: [2, 4],
          mAt: [4, 2],
          key: true,
          details: {
            does: "Persists versioned client snapshots, compiled rules, run state, uploaded workbooks, and downloadable output zips.",
            tech: ["PostgreSQL", "Local file storage"],
            why: "Immutable client snapshots ensure one-off monthly repairs never corrupt the baseline rules for future months.",
          },
        },
      ],
      edges: [
        ["web", "api"],
        ["web", "entra"],
        ["api", "compiler"],
        ["api", "sandbox"],
        ["api", "storage"],
        ["compiler", "llm", "dotted"],
        ["compiler", "storage"],
        ["sandbox", "storage"],
      ],
    },
  },
  dives: [
    {
      id: "validate",
      title: "Files are checked against the structure the client was taught",
      paragraphs: [
        "Before a pay month runs, the uploaded files are compared with the sheet structure stored for that client.",
        "The check looks for a structure change: a sheet, a column, or a field that no longer matches what initialization learned.",
        "When the structure does not match, the user is asked to map the file. The month does not run on a layout the client was not taught.",
      ],
      point:
        "This month’s columns are laid on the taught ones; one does not match, so mapping comes before any rule runs.",
      shows: "A changed layout becomes a mapping task before any rule runs.",
      caption: "The month's files against the structure saved on the client.",
    },
    {
      id: "translate",
      title: "The translator retries when the code does not run",
      paragraphs: [
        "Each plain-language rule is translated into one Python function.",
        "That function is checked. If it fails, translation tries again with the previous code and the error, instead of starting from a blank prompt.",
        "Attempts and time are capped: 5 tries inside 180 seconds. Past that, the rule becomes a stub that returns nothing, and the other rules still translate.",
      ],
      point:
        "Rules translate on their own; one that keeps failing burns its 5 tries and becomes an empty stub while the rest pass.",
      shows: "A rule that never translates costs that rule, not the whole client.",
      caption: "Try, check, retry with the error, or skip that one rule.",
    },
    {
      id: "sandbox",
      title: "Generated rules run in a sandbox",
      paragraphs: [
        "Calculation, the check that runs during translation, and the monthly validation all use one sandbox.",
        "A rule cannot import arbitrary code or open files. Only a fixed set of modules is available. `open` and `setattr` are rejected.",
        "The function has to be the one the translator was asked for. A helper written beside it is never run as the rule.",
      ],
      point:
        "The rule runs inside a closed box: when it reaches for files on the server, it hits the wall.",
      shows: "Payroll rows are checked by code that cannot reach the rest of the server.",
      caption: "What a rule may use, and what is rejected.",
    },
  ],
  limits: {
    notShown: [
      "Client rules, payroll files, layouts and employee data.",
      "Screens of the live app, source code and internal identifiers.",
      "Result figures: the numbers in the promo cut are sample values, not results.",
      "A result figure, until one is confirmed for publication.",
    ],
    deprecated: [
      "The Config Workbench (wizard) is still mounted but deprecated; new configuration uses init and update-rules.",
      "The JSON rule engine was removed; the calculation engine is the hybrid translator only.",
    ],
    reserved: [],
    docsLag: [
      "The operator README still describes a dual JSON plus hybrid rule engine; the live factory is hybrid only.",
      "The same README lists LLM providers the client doesn't call; the client talks to the on-prem LLM over HTTP.",
      "The architecture index still draws the wizard as a peer of the live path.",
    ],
    stack: [
      {
        title: "Backend",
        rows: [
          ["Language", "Python `3.11`"],
          ["API", "FastAPI, Uvicorn; `/api/v2`, app version `2.0.0`"],
          ["Settings and validation", "Pydantic v2, pydantic-settings"],
          ["Database", "PostgreSQL, SQLAlchemy `>=2.0,<2.1`, psycopg2-binary, Alembic"],
          ["Jobs", "Thread pool for init and update-rules; spawn process pool for process"],
          ["LLM access", "On-prem chat completions over `httpx`, LangSmith tracing"],
          ["Rules runtime", "Generated Python, AST checks, sandboxed execution"],
          ["Workbooks and PDF", "openpyxl, pandas, pdfplumber, msoffcrypto-tool"],
          ["Auth", "Microsoft Entra in the app, backend JWT (PyJWT) with roles"],
          ["Logging", "loguru"],
        ],
      },
      {
        title: "Frontend",
        rows: [
          ["Framework", "Next.js `16.1.5` (App Router)"],
          ["UI", "React `19.2.3`, TypeScript 5, Tailwind CSS 4, Radix / shadcn"],
          ["Data", "SWR `^2.4`, next-intl `^4.14`"],
          ["Tables and charts", "@tanstack/react-table, @tanstack/react-virtual, recharts"],
          ["Auth", "@azure/msal-browser `^3.30`"],
        ],
      },
    ],
    stackSource:
      "Versions from the project's requirements, Dockerfile and package.json when the pack was written.",
  },
};
