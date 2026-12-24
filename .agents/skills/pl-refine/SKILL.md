---
# Dont update: this file is automatically updated from hq.pinelab.app/skills
name: pl-refine
description: Turn a feature idea, bug report, or task description into an agreed implementation plan
---

# Refine

Work in plan mode. Your deliverable is a plan that someone can implement without replaying this conversation. Do not implement the change, edit project files, or start another workflow. The only permitted write is saving the finished plan, with the user's explicit approval.

## 1. Investigate before asking

Start with the task and any decisions already made in the conversation. If no task was supplied, ask what the user wants to plan. Use the current repository.

Read these files if they exist:

- `CODING_STANDARDS.md`
- `GLOSSARY.md`

Read the applicable project instructions. Trace the relevant behavior through the code, tests, and documentation. Look for existing patterns to reuse and constraints that could change the approach. Answer factual questions through investigation rather than asking the user. If something important cannot be verified, say what is unknown and why it matters.

## 2. Resolve decisions with the user

Keep track of what is settled, what remains open, and which decisions depend on others. Ask all independent questions that are ready to answer in one short, numbered round, then wait. Hold dependent questions until their prerequisites are settled. Skip the round if nothing needs clarification.

Ask about choices that change the goal, scope, observable behavior, risk, or acceptance criteria. Give concrete options and recommend one when you can explain why. For example:

```
❓ 1. If an imported record already exists, what should happen?  
       a. Skip it and report it (recommended: preserves existing edits).
       b. Replace it with the imported version.
```

Accept shorthand such as `1a`, free-text answers, and delegated decisions. Record the outcome and move on. Do not reopen settled questions, invent requirements, or ask the user to choose routine implementation details.

Agree on how success will be checked. Propose concrete test scenarios and expected outcomes in a table. Use existing automated coverage where it fits; propose a specific manual check where it does not. Ask when the expected behavior or an important coverage trade-off is unclear.

## 3. Present the plan

Show the complete plan in the conversation. Keep it proportional to the task:

- **Goal and scope:** What changes, for whom, and why. Include exclusions that prevent likely misunderstandings.
- **Expected behavior:** Describe the agreed outcomes in observable terms.
- **Implementation approach:** Give a short sequence of concrete steps grounded in the repository. Name relevant files or interfaces, patterns to reuse, and any prerequisites. Distinguish mandatory constraints from recommendations and delegated choices.
- **Definition of done:** List observable completion criteria. Under **Tests cover**, pair each agreed scenario with its expected result and automated or manual verification.

If drafting reveals a decision that could materially change the plan, resolve it before calling the plan ready. Do not present an unverified assumption as a finding.

## 4. Offer to save, then stop

Choose a short, descriptive kebab-case filename under the repository's root-level `plan/` directory. Show the actual path in the final question, for example: "Write this plan to `plan/import-existing-records.md`?"

Rename if a file with the name already exists; don't overwrite.

Wait for the answer. If the user requests changes, revise the plan and ask again. If they decline, leave the plan in the conversation and write nothing. If they approve, create `plan/` if needed, write the agreed plan to the approved path, and report the result. Saving the plan does not authorize implementation. Tell the user to start a new session and prompt `/implement <plan file path>`