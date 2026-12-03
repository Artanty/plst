# AGENTS.md

rules: /Users/artyomantoshkin/server/know/entries/rules.md

Project knowledge lives in the seer knowledge base (migrated from
DECISIONS.md 2026-12-04): call MCP `seer_search` BEFORE work (goals tagged
`src:plst`), distill decisions/fixes via MCP `seer_save` after.

Working agreement: never commit unless the user explicitly asks (know rule 5);
`-d;` deploys are the owner's per-request decision only; stop dev servers
started for a task.

seer MCP transport errors (ENOTFOUND/EAI_AGAIN/timeout) are transient
*.twc1.net DNS flakiness — retry up to 3x before concluding anything.
