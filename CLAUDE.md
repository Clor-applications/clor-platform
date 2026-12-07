# CLOR

Indian GST accounting and business SaaS. React 19 + Vite + Tailwind SPA (`src/`), Express + Prisma + SQLite API (`server/`).

## Where People work stands (read before touching People, Time or Attendance)

The People work of 28–29 Oct 2026 is merged into `main` (PR #50). Start new work from
`origin/main` (fetch first); the local `main` checkout may be stale. What is done, what is
next and how to run the tests: `docs/people/design-v1/TRACKER.md` (latest section at the
end). The owner's live app runs from `/private/tmp/clor-people-latest-20261028` (web 5186 /
API 4002); CI runs on GitHub's own machines since 14 Nov 2026 (the repository is public; `docs/CI-ON-MAC.md` is the old Mac setup).

## Design System

Always read `DESIGN.md` before making any visual or UI decision. Fonts, colours,
spacing, corners, motion and every component are defined there; the live kit page
is linked at its top. Ask the user before departing from it.

**Editorial minimalism (owner, 29 Nov 2026).** The owner did not like the look of
clor.in, Admin center, People and Payroll. A Swiss print direction was adopted from
boards and stopped the same day (local branch `claude/swiss-print-parked`, not for
merge). The owner then tried a minimalist look on the running People app and said to
adopt it. `DESIGN.md` was rewritten for **every surface: clor.in, Admin center, Ops,
Console, People, Payroll, Attendance and Books** (agree Books PRs with its developer).
It replaces the Motion kit (24 Nov), ink primary (25 Nov), the blue primary, the
per-app hue families, TASA Orbiter and Inter. The code moves through the migration PRs
listed at the end of `DESIGN.md`. In short:

- **Palette:** page `#FBFBFA`, white surfaces, hairline `#EAEAEA`, ink `#111111`,
  secondary `#37352F`, muted `#6F6E69`. One muted primary per app for the button and what is chosen
  (Admin cyan, People terracotta, Payroll pine, Attendance umber, Ops teal); no
  gradients, no coloured section or card grounds. The logo orange is artwork only.
- **Colour marks status and data:** tags use five pale tones with a word. Charts use a labelled legend
  or table. Use bars for comparisons, lines for trends, donuts for shares of a total, and heatmaps
  for patterns across groups and time. Links are ink and underlined.
- **Type:** Newsreader (serif, 400) for the page title, clor.in headings and a key
  figure; Geist (400/500/600) for everything else; Geist Mono for identifiers and
  keystroke keys. Sentence case; uppercase only on tags and rail group headings.
- **Shape:** 6px controls, 12px cards and floating layers, pills for tags and
  avatars only. Documents stay square. Flat page; a very soft shadow on floating
  layers only.
- **Controls:** primary button ink (hover `#333333`), secondary white with a light
  edge, 36px (48 on phones). Current place and chosen chip sit on `#EFEEEA`.
- **Layout:** held content width (1080px, 1120 without a rail), 48px above the title,
  count line under it, white cards with 28px padding, 56px table rows on hairlines.
- **Motion:** press scale .98, fades 0.15s; scroll entry on clor.in only; figures
  never animate; reduced motion stops everything.
- **clor.in has its own rules** (section "clor.in" in `DESIGN.md`, owner 6 Dec 2026): futuristic 3D site,
  dark graphite hero on every page, light pages below, blue and logo orange, Rajdhani headings. Home hero is a
  moving tower picture with white pop-up work cards; product heroes use the same cards over a photograph (hero
  cards are settled). Sections below show moving code-built screen pieces on saturated colour panels and tinted
  cards, a new colour per card. Real screens and facts only. Home is
  `website/src/pages/Landing.jsx`; styles in `website/src/styles/futuristic.css`.
- **Money is tabular Geist,** right aligned, ₹ first; never mono.
- Kept product rules: count line, one primary action per screen, status tags only on
  exception rows (lists of people keep Active), tick and cross approvals, no
  card-in-card, light only. Navigation icons stay in full colour; no emoji in copy.
- **Printed documents** (`InvoicePreview.jsx`, `ExpenseVoucher.jsx`, the invoice
  template renderer) stay black on white.

In QA or review, flag any code that does not match `DESIGN.md`.

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. When in doubt, invoke the skill.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec
