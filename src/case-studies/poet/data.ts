/**
 * POET case study. Sources: projects/poet/{README,architecture,highlights}.md (portfo main), the
 * POET moodboard (portfo-design case-studies/moodboards/poet.md, flow-example/others/poet-flow.html)
 * and captures of the live site (maiphh.github.io/poet) taken with headless Chrome on the box:
 * every non-GET request to the donations Worker was blocked, the wall and the receipt status were
 * answered with sample data. No photos of children: the home photo is cropped out.
 */
import type { CaseStudyData } from "~/lib/case";

export const poet: CaseStudyData = {
  motion: "poet",
  hero_name: "POET",
  hero_mark: "youth charity",
  hero_tag: "donations · PayOS",
  hero_w: 3.14,
  overview: {
    problem:
      "POET, a youth charity, wanted a site that tells the story of its school visits and lets people give online, with a public wall of gifts. Static pages can't be trusted to decide that a payment happened, and a donor's name shouldn't go public without someone checking it.",
    solution:
      "Static pages on GitHub Pages for the story, and one Cloudflare Worker as the only process that talks to PayOS or the database. The Worker creates the payment, accepts PayOS's signed webhook, stores the gift in D1 and serves the wall, which shows a gift only after an admin publishes it.",
  },
  highlight: {
    title: "From a chosen gift to a thank-you letter",
  },
  how: {
    summary:
      "Static pages on GitHub Pages for the story, paired with a single Cloudflare Worker that owns PayOS checkout, webhook verification, D1 storage, and admin moderation.",
    stack: [
      {
        label: "Pages",
        value: "HTML, CSS, JS",
        version: "no framework",
        icons: ["html", "css", "javascript"],
      },
      { label: "Hosting", value: "GitHub Pages", icons: ["github"] },
      { label: "API", value: "Cloudflare Worker", icons: ["cloudflare"] },
      { label: "Database", value: "D1", icons: ["sqlite"] },
      { label: "Checkout", value: "PayOS" },
    ],
    flow: {
      cols: 4,
      label: "High-level system architecture of POET",
      keyLabel: "on a donation's path",
      nodes: [
        {
          id: "visitor",
          title: "Donors & visitors",
          sub: "story, gifts, public wall",
          at: [1, 1],
          mAt: [1, 1],
          key: true,
          details: {
            does: "Reads POET's story, chooses a gift, pays on PayOS, receives a thank-you letter, and views the public wall.",
            tech: ["Browser client"],
            why: "Personal thank-you letter details stay in the donor's browser; the public status API never exposes them.",
          },
        },
        {
          id: "admin",
          title: "POET admins",
          sub: "moderate & publish wall",
          at: [2, 1],
          mAt: [1, 2],
          details: {
            does: "Signs in to review paid gifts and publish or hide them on the public donor wall.",
            tech: ["Session-authenticated admin UI"],
            why: "Paid gifts never appear publicly until an admin approves them.",
          },
        },
        {
          id: "pages",
          title: "Static site",
          sub: "GitHub Pages",
          at: [1, 2],
          mAt: [2, 1],
          key: true,
          details: {
            does: "Serves the charity story, donation form, receipt status page, public wall, and admin interface.",
            tech: ["Static HTML, CSS, JavaScript", "GitHub Pages"],
            why: "Keeps hosting free and fast while never trusting the frontend to decide whether a payment succeeded.",
          },
        },
        {
          id: "worker",
          title: "Cloudflare Worker",
          sub: "API, webhooks, auth",
          at: [1, 3],
          mAt: [3, 1],
          key: true,
          details: {
            does: "Creates PayOS payment links, verifies signed webhooks, serves receipt status and the public wall, and authenticates admin actions.",
            tech: ["Cloudflare Workers", "CORS restricted to site origin"],
            why: "Acts as the single trusted boundary holding PayOS secrets and database access.",
          },
        },
        {
          id: "d1",
          title: "D1 database",
          sub: "gifts, wall, sessions",
          at: [1, 4],
          mAt: [4, 1],
          key: true,
          details: {
            does: "Persists donation records, payment status, publication state, and admin sessions.",
            tech: ["Cloudflare D1 (SQLite)"],
            why: "The public wall queries only paid and published gifts, masking anonymous donors automatically.",
          },
        },
        {
          id: "payos",
          title: "PayOS",
          sub: "checkout & webhooks",
          at: [2, 3],
          mAt: [3, 2],
          key: true,
          details: {
            does: "Hosts payment checkout and sends signed webhooks to the Worker when a transfer settles.",
            tech: ["PayOS payment links & webhooks"],
            why: "Only a signed PayOS webhook flips a gift to paid; browser return URLs are strictly read-only receipts.",
          },
        },
      ],
      edges: [
        ["visitor", "pages"],
        ["admin", "pages"],
        ["pages", "worker"],
        ["worker", "d1"],
        ["worker", "payos"],
      ],
    },
  },
  dives: [
    {
      id: "donate",
      title: "A gift is a real PayOS payment",
      paragraphs: [
        "The form asks the Worker to create a PayOS payment. The Worker stores the gift and returns the checkout link.",
        "PayOS tells the Worker when the payment lands. The signature is checked, and only then is the gift marked paid.",
        "Returning to the site does not mark it paid. That page is a receipt.",
      ],
      point:
        "PayOS’s signed notice arrives, the signature checks out, and the waiting gift flips to paid.",
      shows: "The donation is a real payment, recorded by the server.",
      caption: "PayOS checkout, then a signed notice that the gift was paid.",
    },
    {
      id: "wall",
      title: "A donor is shown on the site",
      paragraphs: [
        "The public wall shows the name, or “Một nhà hảo tâm” when “Ẩn danh” is ticked, with the message, the amount and when it was paid.",
        "A gift appears there after it is paid and an admin publishes it.",
      ],
      point:
        "Once paid and published, the gift lands on the public wall: the name, or “Một nhà hảo tâm”.",
      shows: "A real donation can be seen on the frontend.",
      caption: "A drawing of the gift wall, in place of the screenshot. No donor data.",
    },
  ],
  limits: {
    notShown: [
      "No photos of children: the site has real trip photos, and this page leaves them out.",
      "Worker secrets, the D1 database id, the Cloudflare account id and admin credentials.",
      "Real donors: the wall and the letter here use sample data.",
    ],
    deprecated: [
      "The admin page still accepts a bearer token as a fallback to the username and password session.",
    ],
    reserved: [
      "Gift prices on the Ủng hộ page are examples until POET confirms them, so amounts in the screenshots are samples.",
      "Đồng hành, the corporate packages page, is a page of its own and not part of the donation flow.",
    ],
    docsLag: [
      "The pack's highlights.md is one line; the donation loop on this page is taken from its README and architecture notes.",
    ],
    stack: [
      {
        title: "Site",
        rows: [
          [
            "Pages",
            "Static HTML, CSS and JavaScript; web components `site-header`, `site-footer`, `site-lightbox`",
          ],
          ["Fonts", "Baloo 2, Itim, Nunito"],
          ["Hosting", "GitHub Pages from `/` on `master`"],
        ],
      },
      {
        title: "Donations",
        rows: [
          ["API", "Cloudflare Worker `poet-donations`, Wrangler, compatibility date 2026-01-01"],
          ["Database", "D1 `poet-donations`"],
          ["Checkout", "PayOS, signed webhook `/api/webhooks/payos`"],
        ],
      },
    ],
    stackSource: "From projects/poet/README.md and architecture.md.",
  },
};
