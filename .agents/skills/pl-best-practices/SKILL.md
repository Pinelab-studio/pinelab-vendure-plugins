---
# Dont update: this file is automatically updated from hq.pinelab.app/skills
name: pl-best-practices
description: Read before writing or reviewing any code, including tests, Vendure, its plugins, and its React dashboard.
---

- **Respect the agreed behavior.** Reuse decisions from the task or plan. Make routine technical choices without reopening settled questions. State assumptions that affect the outcome; surface conflicts rather than silently changing the requirement.
- **Choose the smallest supported solution.** Prefer existing framework capabilities. If a supported hook cannot meet the requirement, explain the limitation and the closest supported alternative; don’t hide a workaround in the code.
- **Keep scope narrow.** Don’t add speculative features, configuration, single-use abstractions, or handling for impossible states. A rare, low-impact case can stay out of scope if it isn’t required; don’t dismiss a case just because it’s rare.
- **Organize by feature.** Keep related behavior, tests, and documentation together so a change to one domain doesn’t require edits scattered throughout the repository.
- **Don't write comments or docs.** Do not add comments or documentation describing the implementation unless explicitly asked.

# References

- \[Testing\](references/[testing.md](http://testing.md)) — read when planning, writing, or reviewing unit, integration, or end-to-end tests.
- \[Vendure\](references/[vendure.md](http://vendure.md)) — read when implementing or reviewing Vendure code, plugins, or React dashboard extensions.

For Vendure tests, read both references.