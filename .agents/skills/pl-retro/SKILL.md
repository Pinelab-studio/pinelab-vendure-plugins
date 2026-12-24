---
# Dont update: this file is automatically updated from hq.pinelab.app/skills
name: pl-retro
description: Use the current session to document improvements in the project
---

Run at the end of a review. Look across the whole review, not just the last change. Proactively propose the smallest improvements that would have prevented a problem or made a success repeatable. Link each proposal to a finding and its consequence; present the highest-impact proposal first. Don’t invent a change for every category.

- **Repository automation.** If a violation is reliably detectable, propose the check that would have caught it and where it should run. Inspect existing scripts, hooks, and CI first: wiring an existing check into CI may be enough. Use tests for behavior, lint for banned syntax or APIs, and dependency checks for module boundaries.

- **Repository Markdown.** Read applicable `CODING_STANDARDS.md` and `GLOSSARY.md` together when present, and check repository and accessible global `AGENTS.md` files. If clearer guidance would have helped, propose exact wording and a path: `CODING_STANDARDS.md` for design rules requiring judgment, `GLOSSARY.md` for agreed domain terms, or `AGENTS.md` for commands, environment URLs, and navigation. Reuse existing guidance and preserve its scope. If finding information was costly, suggest a narrower query, useful log, or existing read-only source. Don’t expand permissions.

- **Upstream skills.** Flag contradictions with `pl-best-practices`: cite the guidance, what the project did instead, and any known reason. A project exception is not by itself a reason to change a skill. If the review shows that this or another upstream skill is wrong, unclear, or missing reusable guidance, name the skill and propose exact wording for its maintainer. Report the proposal to the user; don’t edit the skill, add a local override, or change code just to resolve the contradiction.

- **What would help another project?** Surface verified findings even if nothing should change here: a Vendure workaround and the version where it was needed, an SEO indexing pitfall, or a measured performance improvement. State when the lesson applies; don’t present a single observation as a universal rule.

- **Is anything worth remembering?** Only if the Pinelab HQ MCP memory tool is available, check for an existing entry and propose exact wording and scope: client-specific for a durable local fact, shared for a transferable lesson without client details. Without the MCP, report the takeaway without offering to save it.

**Ask before writing.** Show the evidence, proposed check or wording, and destination. When adding a coding standard, offer to move and deduplicate remaining standards from applicable `AGENTS.md` files as a separately approvable cleanup, preserving directory or global scope. Apply repository changes or save memory only with explicit approval. Don’t repackage a declined suggestion.

Report what changed and where. For an automated check, show it catches the violation and passes on valid code. If there’s no useful finding, say so and stop.