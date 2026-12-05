# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`. Do not publish them to GitHub Issues.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`.
- The spec is `.scratch/<feature-slug>/spec.md`.
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file.
- When a skill assigns a status or label, record that value in a `Status:` line near the top of the file. For example, `/to-spec` uses `Status: ready-for-agent`.
- Append comments and conversation history under a `## Comments` heading.

## When a skill says "publish to the issue tracker"

Create the appropriate file under `.scratch/<feature-slug>/`, creating the directory if needed.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. Resolve a ticket number within its feature directory; ask for the feature if the number is ambiguous.

## Wayfinding operations

Used by `/wayfinder`. The map is a file with one child file per ticket.

- Map: `.scratch/<effort>/map.md`, containing Notes / Decisions-so-far / Fog.
- Child ticket: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`. A `Type:` line records `research`, `prototype`, `grilling`, or `task`. A `Status:` line records `claimed` or `resolved` when applicable.
- Blocking: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every listed ticket is `resolved`.
- Frontier: scan the effort's issues for open, unblocked, unclaimed tickets; the lowest number wins.
- Claim: set `Status: claimed` and save before any work.
- Resolve: append the answer under `## Answer`, set `Status: resolved`, then append a context pointer (gist + link) to Decisions-so-far in `map.md`.
