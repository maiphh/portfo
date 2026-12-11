/**
 * Ecom shop template case study, with Mirror Now as the first shop built on it. Sources:
 * projects/ecom/{README,architecture,highlights}.md and projects/ecom/mirror-now/*.md (portfo
 * main), the Ecom moodboard (portfo-design case-studies/moodboards/ecom.md,
 * flow-example/others/ecom-flow.html) and its recorded `npm run shop -- demo` output
 * (assets/ecom/shop-demo-output.json, an in-memory run with sample products). Both repos are
 * private: every artifact here is an illustration, no code links, no sales figures.
 */
import type { CaseStudyData } from "~/lib/case";

export const ecom: CaseStudyData = {
  motion: "ecom",
  hero_name: "Ecom",
  hero_mark: "many storefronts",
  hero_tag: "one engine · many fronts",
  hero_w: 3.12,
  overview: {
    problem:
      "A small shop's code tends to tangle the money with the pages: a discount becomes a branch in checkout, a new payment provider edits the order logic, and the next client's store starts as a copy of the last one.",
    solution:
      "Put the shop in one TypeScript engine (catalog, cart, pricing, stock, payments and the order state machine) and make every storefront a thin host that calls it. A test fails the suite if the engine imports Next.js or React. A new discount, payment provider or storefront is added beside the engine, not inside checkout.",
  },
  how: {
    summary:
      "A thin Next.js host (storefront and seller desk) sits in front of a framework-free TypeScript commerce engine that talks to payments, storage, auth, and media through explicit ports.",
    stack: [
      { label: "Engine", value: "TypeScript", version: "no React", icons: ["typescript"] },
      { label: "Host", value: "Next.js", version: "16.3.6", icons: ["nextjs"] },
      {
        label: "Database",
        value: "Postgres, Drizzle",
        version: "0.45",
        icons: ["postgresql", "drizzle"],
      },
      { label: "Payments", value: "PayOS", version: "2.0.5" },
      { label: "Auth", value: "Neon Auth", icons: ["neon"] },
      { label: "Tests", value: "Vitest", version: "5", icons: ["vitest"] },
    ],
    flow: {
      cols: 4,
      label: "High-level system architecture of Ecom",
      keyLabel: "on an order's path",
      groups: { core: "Core engine" },
      nodes: [
        {
          id: "pages",
          title: "Storefront & Desk",
          sub: "Next.js host UI",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "The buyer storefront and seller admin desk. Renders themes and translates engine result codes into UI messages or redirects.",
            tech: ["Next.js, React, Tailwind CSS"],
            why: "Pages never import payment, database, or media SDKs, so building a new client storefront never touches checkout logic.",
          },
        },
        {
          id: "services",
          title: "Auth & Media",
          sub: "Neon Auth & Cloudinary",
          at: [2, 2],
          mAt: [1, 2],
          details: {
            does: "Handles buyer/seller authentication (Neon Auth) and product image hosting (Cloudinary).",
            tech: ["Neon Auth", "Cloudinary"],
            why: "Isolated behind engine boundaries so storefronts stay decoupled from third-party SDKs.",
          },
        },
        {
          id: "engine",
          title: "Shop engine",
          sub: "catalog, cart, orders",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          group: "core",
          details: {
            does: "Framework-free TypeScript core owning catalog, cart, composable discount pricing, stock, and the order state machine.",
            tech: ["Pure TypeScript", "Automated boundary tests"],
            why: "Enforcing zero React/Next imports makes the entire commerce core reusable across storefronts and testable without a web server.",
          },
        },
        {
          id: "pay",
          title: "Payment adapter",
          sub: "charge, verify, COD",
          at: [1, 3],
          mAt: [3, 1],
          key: true,
          group: "core",
          details: {
            does: "Provider-agnostic payment port that creates charges, verifies webhook signatures, and supports cash on delivery as a distinct order state.",
            tech: ["Payment port & registry"],
            why: "Adding a new payment provider means implementing one adapter without changing checkout or the order state machine.",
          },
        },
        {
          id: "storage",
          title: "Storage gateway",
          sub: "Postgres or in-memory",
          at: [2, 3],
          mAt: [3, 2],
          key: true,
          group: "core",
          details: {
            does: "Abstracts persistence behind a storage port with a Drizzle/Postgres implementation for production and an in-memory gateway for tests.",
            tech: ["Drizzle ORM", "In-memory test gateway"],
            why: "Running tests against a real in-memory implementation exercises the full engine without mocks.",
          },
        },
        {
          id: "payos",
          title: "PayOS",
          sub: "checkout & webhooks",
          at: [1, 4],
          mAt: [4, 1],
          key: true,
          details: {
            does: "Hosts checkout and delivers signed payment webhooks back to the payment adapter.",
            tech: ["PayOS payment links & webhooks"],
            why: "Returning to the browser never marks an order paid; only a verified webhook accepted by the order state machine does.",
          },
        },
        {
          id: "db",
          title: "PostgreSQL",
          sub: "catalog, orders, stock",
          at: [2, 4],
          mAt: [4, 2],
          key: true,
          details: {
            does: "Stores products, inventory, orders, receipts, and discount rules.",
            tech: ["Neon PostgreSQL"],
            why: "Single source of truth shared by both the buyer storefront and the seller desk.",
          },
        },
      ],
      edges: [
        ["pages", "engine"],
        ["engine", "pay"],
        ["engine", "storage"],
        ["engine", "services"],
        ["pay", "payos"],
        ["storage", "db"],
      ],
    },
  },
  dives: [
    {
      id: "payment",
      title: "The shop takes a real payment",
      paragraphs: [
        "Checkout charges through PayOS. When PayOS confirms the payment, and the amount and the order match, the order is marked paid.",
        "A notice for a cancelled order is rejected. Coming back to the site is not what marks the order paid.",
        "Cash on delivery is a separate choice. It does not create a charge.",
      ],
      point:
        "The order stays pending until PayOS confirms a matching amount; only that opens the gate to paid.",
      shows: "A paid order is a real payment, not a label the page flips on its own.",
      caption: "PayOS confirms the payment. The order machine records it.",
    },
    {
      id: "admin",
      title: "The seller runs the shop from an admin desk",
      paragraphs: [
        "The desk sits beside the storefront. The seller edits the catalog, follows orders, and manages sales.",
        "Buyers do not see it. `/admin` sends a seller to the desk.",
        "The desk uses the same engine as the store. It does not keep a second copy of checkout.",
      ],
      point:
        "Buyers come in through the store and the seller through /admin, and both land on the same engine.",
      shows: "Shopping and running the shop are two doors into one system.",
      caption: "Catalog, orders and sales, from the seller desk.",
    },
    {
      id: "store",
      title: "A new store is a new front, not a new engine",
      paragraphs: [
        "The catalog, the cart, the price, the stock, the payment and the orders live in one engine.",
        "A new shop is another set of pages that call that engine. Mirror Now is the first.",
        "Changing a page does not rewrite checkout.",
      ],
      point:
        "A new store is a new set of pages that plugs into the engine Mirror Now already uses.",
      shows: "The next store starts from the same engine Mirror Now uses.",
      caption: "Pages change. The engine stays.",
    },
  ],
  extra: {
    id: "mirror-now",
    rail: "Mirror Now",
    title: "Mirror Now: the first shop built on the template",
    paragraphs: [
      "Mirror Now is a buyer storefront and a seller desk on top of the engine. It adds the Next.js app around `src/shop`, not a new engine: catalog, cart, PayOS, the order machine, Neon Auth, Cloudinary and Drizzle are the template's.",
      "The look is the CSS variables at the top of `globals.css`, the shared pieces in `src/storefront` and the pages under `(store)`. A change to a colour, a product card or a desk page doesn't add a branch to `placeOrder`.",
      "The next client shop is meant to be a sibling of Mirror Now, not a rewrite of the engine. Today the engine's sources are copied into the Mirror Now repo rather than consumed as a package.",
    ],
  },
  limits: {
    notShown: [
      "No code links: the Ecom and Mirror Now repos are private.",
      "No public shop URL and no sales figures.",
      "Payment keys stay in `.env`.",
    ],
    deprecated: [
      "The engine is copied into the Mirror Now repo, not consumed as a published package.",
    ],
    reserved: [
      "A coupon is described as another producer for `priceCart`; this page doesn't claim one ships today.",
      "The next client shop is a plan: a sibling of Mirror Now on the same engine.",
    ],
    docsLag: [
      "Ecom's latest commit drops the small Next.js example host the pack still describes.",
      "Mirror Now's `package.json` name is still `ecom`.",
    ],
    stack: [
      {
        title: "Template (engine)",
        rows: [
          ["Shop", "TypeScript, no React inside `src/shop`"],
          ["Example host", "Next.js `16.3.6`, React 19"],
          [
            "Database",
            "Postgres via Drizzle (`drizzle-orm` `0.45`) and `@neondatabase/serverless`",
          ],
          ["Auth", "Neon Auth (`@neondatabase/auth`); `ADMIN_EMAILS` grants admin"],
          ["Payments", "PayOS (`@payos/node` `2.0.5`), webhook `/api/hooks/payos`"],
          ["Images", "Cloudinary"],
          ["Tests", "Vitest 5"],
        ],
      },
      {
        title: "Mirror Now",
        rows: [
          ["App", "Next.js `16.3.6`, React 19, TypeScript, Tailwind 4"],
          ["Engine", "The template's `src/shop`, copied in"],
          ["Services", "Neon Postgres, Neon Auth, PayOS, Cloudinary"],
        ],
      },
    ],
    stackSource: "From projects/ecom/README.md and projects/ecom/mirror-now/README.md.",
  },
};
