# Domain Docs

How engineering skills consume this repo's domain documentation when exploring the codebase.

## Layout

This is a single-context repo:

- `GLOSSARY.md` at the repo root defines domain terms.
- `docs/adr/` holds architecture decision records.

## Before exploring

- Read root `GLOSSARY.md`.
- Read ADRs in `docs/adr/` that concern the area being changed.
- If these files or directories do not exist, proceed silently. Do not flag their absence or suggest creating them upfront. `/domain-modeling`, reached through `/grill-with-docs` and `/improve-codebase-architecture`, creates them when terms or decisions are resolved.

## Use the glossary's vocabulary

Use the glossary's terms in issue titles, proposals, hypotheses, tests, and specs. Do not substitute synonyms the glossary avoids.

If a required concept is missing, first check that it belongs to this domain. Note a real gap for `/domain-modeling`.

## Flag ADR conflicts

If a proposal contradicts an ADR, name the ADR and explain the conflict instead of silently overriding the decision.
