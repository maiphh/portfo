/**
 * OpenPortfo case study. Sources: projects/openportfo/{README,architecture,highlights}.md (portfo
 * main), the public repo github.com/maiphh/openportfo @786196b (backend/app/services/llm,
 * ports/chat_idempotency.py, frontend/package.json), and the OpenPortfo moodboard
 * (portfo-design case-studies/moodboards/openportfo.md, flow-example/others/openportfo-flow.html).
 * A personal project (Phu, 2026-10-22). Screens are local renders of the public repo with
 * in-memory fakes and sample holdings.
 */
import type { CaseStudyData } from "~/lib/case";

export const openportfo: CaseStudyData = {
  motion: "op",
  hero_name: "OpenPortfo",
  hero_mark: "side by side",
  hero_tag: "crypto + VN stocks · one book",
  hero_w: 6.23,
  credit: {
    lead: "UI credit: the frontend is cloned from the dashboard of",
    label: "OpenStock by Open Dev Society",
    href: "https://github.com/Open-Dev-Society/OpenStock",
    rest: ", an open-source market platform.",
  },
  overview: {
    problem:
      "Crypto and Vietnamese stocks usually live in different apps, with different price sources and currencies. Live price sockets are overkill for someone checking a book a few times a day, and calling a market API once per table row is slow and gets rate-limited.",
    solution:
      "One book for both markets, priced on demand: quotes are pulled when someone opens or refreshes it and once a day by a scheduled job, cached for minutes, and batched per refresh. An AI agent works the same book through tools that only see the signed-in user's data.",
  },
  how: {
    summary:
      "A Next.js client talks to FastAPI on Elastic Beanstalk through API Gateway. DynamoDB holds live records, S3 and Athena handle price history, and EventBridge schedules daily jobs on Lambda.",
    stack: [
      { label: "UI", value: "Next.js", version: "15.5", icons: ["nextjs"] },
      { label: "API", value: "FastAPI", version: "Python 3.12", icons: ["fastapi"] },
      { label: "Records", value: "DynamoDB", icons: ["dynamodb"] },
      { label: "History", value: "S3 + Athena", icons: ["s3", "athena"] },
      {
        label: "Jobs",
        value: "EventBridge → Lambda",
        icons: ["eventbridge", "lambda"],
      },
      { label: "Markets", value: "CoinGecko, vnstock" },
    ],
    flow: {
      cols: 4,
      label: "High-level system architecture of OpenPortfo",
      keyLabel: "on a page load's path",
      groups: { job: "Daily jobs" },
      nodes: [
        {
          id: "browser",
          title: "Next.js client",
          sub: "portfolio UI & chat",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "Search, holdings, watchlist, asset charts, and the AI chat panel. Prices refresh on demand rather than over live sockets.",
            tech: ["Next.js, React, lightweight-charts"],
            why: "The browser never calls market APIs directly; every quote goes through the backend so caching and batching live in one place.",
          },
        },
        {
          id: "gw",
          title: "API Gateway",
          sub: "HTTP API entry",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          details: {
            does: "Routes client REST traffic to the FastAPI backend.",
            tech: ["AWS API Gateway (HTTP API)"],
            why: "Provides a clean public entry point for REST requests while long-lived SSE chat streams can target Beanstalk directly.",
          },
        },
        {
          id: "api",
          title: "FastAPI & AI agent",
          sub: "Elastic Beanstalk",
          at: [1, 3],
          mAt: [3, 1],
          key: true,
          details: {
            does: "Serves users, holdings, valuation, news, and the tool-using chat agent behind one backend.",
            tech: ["FastAPI, Python", "11 user-scoped agent tools + SSE"],
            why: "Tools receive the resolved user identity on the server and use per-request idempotency keys, so retries never double-add holdings.",
          },
        },
        {
          id: "db",
          title: "DynamoDB",
          sub: "holdings & cache",
          at: [1, 4],
          mAt: [4, 1],
          key: true,
          details: {
            does: "Stores user accounts, holdings, watchlists, news items, and short-lived quote caches.",
            tech: ["Amazon DynamoDB"],
            why: "Caching quotes for 10 minutes prevents rendering a portfolio table from triggering one external API call per row.",
          },
        },
        {
          id: "s3",
          title: "S3 + Athena",
          sub: "history & analytics",
          at: [2, 4],
          mAt: [5, 1],
          details: {
            does: "Stores historical price series and daily portfolio snapshots in S3, queried on demand with Athena.",
            tech: ["Amazon S3, Amazon Athena"],
            why: "Keeps historical series as cheap files queried only when needed instead of inflating operational database costs.",
          },
        },
        {
          id: "mk",
          title: "Market & news feeds",
          sub: "CoinGecko, vnstock, RSS",
          at: [2, 3],
          mAt: [3, 2],
          key: true,
          details: {
            does: "Supplies crypto quotes (CoinGecko), Vietnamese stock data (vnstock), and RSS news matched to portfolio symbols.",
            tech: ["CoinGecko API, vnstock, RSS"],
            why: "Batched server-side pulls respect rate limits and fall back to the last cached quote if an upstream provider fails.",
          },
        },
        {
          id: "llm",
          title: "LLM provider",
          sub: "OpenAI-compatible",
          at: [3, 3],
          mAt: [4, 2],
          details: {
            does: "Powers the chat agent's reasoning and tool selection, with fallback models configured.",
            tech: ["OpenAI-compatible API"],
            why: "The model only proposes tool calls; it never sees user tokens or touches DynamoDB directly.",
          },
        },
        {
          id: "clock",
          title: "EventBridge",
          sub: "daily schedule",
          at: [2, 1],
          mAt: [6, 1],
          group: "job",
          details: {
            does: "Triggers the daily background batch on a fixed schedule.",
            tech: ["Amazon EventBridge"],
            why: "Decouples scheduled maintenance from the user-facing web server.",
          },
        },
        {
          id: "lambda",
          title: "Lambda & SES",
          sub: "snapshots, news, email",
          at: [2, 2],
          mAt: [6, 2],
          group: "job",
          details: {
            does: "Fetches daily RSS news into DynamoDB, writes portfolio snapshots to S3, and sends opt-in summary emails via SES.",
            tech: ["AWS Lambda, Amazon SES"],
            why: "Runs strictly for scheduled jobs rather than serving page loads, keeping idle compute cost near zero.",
          },
        },
      ],
      edges: [
        ["browser", "gw"],
        ["gw", "api"],
        ["api", "db"],
        ["api", "mk"],
        ["api", "s3"],
        ["api", "llm", "dotted"],
        ["clock", "lambda"],
        ["lambda", "mk"],
        ["lambda", "db"],
        ["lambda", "s3"],
      ],
    },
  },
  dives: [
    {
      id: "agent",
      title: "A chat agent that works on your portfolio",
      paragraphs: [
        "The chat can look up holdings, quotes and news, and it can add or remove a holding or a watchlist item.",
        "It only sees the signed-in user's book. A tool runs on the server. The model never receives a token.",
        "The agent does not claim the book changed unless that tool succeeded.",
      ],
      point:
        "You ask in chat, a server tool changes your book, and only then does the agent say it is done.",
      shows: "The chat is a way to use the portfolio, not a separate app beside it.",
      caption: "The agent calls the same book the screens use.",
    },
    {
      id: "news",
      title: "News is fetched from RSS",
      paragraphs: [
        "A daily job reads RSS feeds and stores the items.",
        "Each item is matched to the symbols on a person's book, so the list is about what they hold.",
        "The browser does not call the feeds. The job does.",
      ],
      point: "Feed items that match a symbol you hold move into your list; the rest pass by.",
      shows: "News arrives on its own, matched to the book.",
      caption: "RSS in, then a list tied to the person's symbols.",
    },
    {
      id: "email",
      title: "Updates go out by email",
      paragraphs: [
        "The same daily job can send a summary: performance, price changes and news.",
        "It is sent when someone has asked for it.",
        "Opening the site does not send the mail. The scheduled job does.",
      ],
      point: "A daily job sends the summary to your inbox; you never have to open the site.",
      shows: "The book can reach you without you opening it.",
      caption: "Performance, price changes and news, in one email.",
    },
  ],
  limits: {
    notShown: [
      "No live deployment is linked: the AWS environment isn't kept running.",
      "Holdings, names and amounts in the screens are sample data from the in-memory backend.",
      "No AWS account ids, keys or model provider keys.",
    ],
    deprecated: [
      "`frontend-temp/` is a small Vite viewer used while the API was the thing under test; `frontend/` is the app.",
    ],
    reserved: [
      "The design puts the UI on S3 and CloudFront. CloudFront wasn't available in the AWS account it ran on, so the static export was served from Elastic Beanstalk.",
      "Exchange rates are an admin, on-demand call in the design, not a per-row fetch.",
    ],
    docsLag: [
      "`docs/architecture-design.md` still reads as the original plan; the stack here is checked against `backend/requirements.txt` and `frontend/package.json`.",
    ],
    stack: [
      {
        title: "App",
        rows: [
          [
            "UI",
            "Next.js `15.5.23`, React `19.1.0`, `lightweight-charts` `^5.2.1`, Tailwind 4, Radix",
          ],
          ["API", "FastAPI `>=0.115`, Uvicorn, Pydantic Settings, httpx, PyJWT, Python 3.12"],
          ["Markets", "CoinGecko; `vnstock` `>=4.0.5`; `feedparser` for RSS"],
          ["Agent", "OpenAI-compatible chat completions, tool registry, SSE progress"],
        ],
      },
      {
        title: "AWS",
        rows: [
          ["Edge", "API Gateway HTTP API, `/api/*` proxied to FastAPI"],
          ["Compute", "Elastic Beanstalk (API and the static export); Lambda for jobs"],
          ["Data", "DynamoDB; S3 queried with Athena"],
          ["Jobs and mail", "EventBridge schedule; SES (optional)"],
          ["Infra", "CloudFormation; LocalStack for local runs"],
        ],
      },
    ],
    stackSource:
      "From frontend/package.json and backend/requirements.txt in the public repo @786196b.",
  },
};
