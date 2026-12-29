---
# Dont update: this file is automatically updated from hq.pinelab.app/skills
name: pl-review
description: Review code and offer concrete fixes
---

## Review the right diff

- **PR:** verify the repository, check out the branch locally, and review from the merge base with the PR base to the pinned head SHA. Read review comments and CI results. Before handover, recheck the head; review and test any new changes.
- **Branch:** check it out locally and review `main...HEAD`. If local `main` is behind `origin/main`, prefer `origin/main...HEAD`. **Local:** include staged, unstaged, and relevant untracked files. With no argument, prefer local changes, otherwise use the branch diff. Don’t use worktrees or overwrite unrelated work.

## Check the change

Read the task or plan, applicable project instructions, `GLOSSARY.md` and `CODING_STANDARDS.md` when present. Use `pl-best-practices` for code and test guidance. Distinguish requirements from assumptions; ask for clarification only when the answer would change the review.

Read the tests first. Do they exercise observable behavior, including failures? For a bug fix, look for a regression test that fails before and passes after. If uncertain, run the focused test with the fix reverted in a disposable copy. If it still passes, name the missing case. Leave the working tree alone.

Trace the changed path through its callers, guards, and tests. Check correctness at boundaries, on retries, and under concurrency; readability and ownership; authorization and safe data handling; and how costs grow with input size. For a new dependency check need, maintenance, license, and security. For an upgrade check migration notes, transitive lockfile changes, and affected behavior. Run relevant checks against the reviewed diff.

Count source lines added plus removed; exclude lockfiles, generated output, and non-source files. **Over 1,000:** warn with the actual count and ask whether to split into multiple PRs. Propose a split along named feature or dependency boundaries. Size alone is not a defect.

## Keep the handover short

Start with `Verdict: ready / changes needed / verification incomplete | Risk: High / Medium / Low — reason`. Name the reviewed diff and expected user-visible change in one sentence. 

**Overall risk** is independent of the verdict. Use the highest match: **High** for adding/removing custom fields, payments or checkout changes, widespread harm, or data loss; **Medium** for price changes, new promotions, Vendure config/strategy changes, or newly fetched storefront GraphQL fields; **Low** otherwise for limited-impact changes. On a PR, append or replace the trailing `[High]`, `[Medium]`, or `[Low]` tag; preserve the rest of the title and report an update failure. Don’t otherwise edit the PR, push, comment, approve, or merge without explicit authorization.

**Decisions:** list each finding once, highest impact first. Use one line: number, High/Medium/Low impact, `file:line`, concrete consequence, and smallest proposed fix. Example: `1. Medium · cart.ts:42 — Changing quantity leaves the old line total on screen. Recalculate it on update?` Label pre-existing issues; don’t block on preference. Put any split proposal in the same list. Give the reply key once, each option on its own line: `a) take the proposal` and `b) keep as is`. Offer `c)` only alongside a real, named alternative. Accept replies like `1a, 2b`. If there are no decisions, say so and continue. Give additional explanation on why this meeds fixing below the choices: "Example case: when user does X, then Y"

**Checks:** briefly distinguish local results from CI or user-reported results. **How to verify manually:** always give the shortest normal product flow and expected result, or say there’s no user-visible flow. No setup commands, mocks, or confirmation question. Manual verification is not a gate.

## Close, then run retro

Wait for answers to open review decisions. Apply only selected fixes, add regression coverage for defects, and rerun affected checks. Report what changed; accepted is not fixed, and silence is not approval. Delete the reviewed task’s plan files without asking. Preserve unrelated plans.

On the reviewed branch, create the local marker without staging anything, even if changes are uncommitted:

```sh
git commit --allow-empty --only -m "chore: complete self-review" --trailer "Reviewed: true"
```

The marker records that a review happened, not that a revision passed. \*\*After the marker, run `/pl-retro` once\*\* for the whole review. Keep its proposals separate from the review decisions.