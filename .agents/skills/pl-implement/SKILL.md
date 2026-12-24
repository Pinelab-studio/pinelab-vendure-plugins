---
# Dont update: this file is automatically updated from hq.pinelab.app/skills
name: pl-implement
description: Implement a plan file or task description using test driven development
---

1. **Start from the request.** Accept a plan file or a task description. If neither is supplied, ask for one. Read the project instructions, affected code, and nearby tests. Discover the repository’s own test and verification commands. Ask only when a missing decision changes the expected behavior or makes proceeding unsafe.
2. **Work one behavior at a time.** For a bug, start with a test that reproduces it. Otherwise, start with the main expected outcome, implement code, then cover edge and failure cases.

- **Red:** Write a focused test through a public interface. Observe it fail for the expected reason, not because setup is broken. If it already passes, check what it proves; do not manufacture a failure.
- **Green:** Make the smallest change that satisfies the behavior. Run the new test and relevant earlier tests.
- **Refactor:** With tests green, simplify the changed code where useful and rerun affected tests. Avoid unrelated cleanup.

Assert observable outcomes, not internal calls. Use the smallest test that can actually prove the behavior. For documentation or static changes with no behavioral impact, verify the result directly instead of inventing a test.

3. **Verify the result.** Run the repository’s required test suite, lint, type, and build checks as applicable. Perform required manual checks yourself. For browser changes, exercise the affected flow in a browser; do not describe mocked checks as end-to-end proof. Apply the project’s release and changelog policy.
4. **Hand over for review.** Leave changes local and uncommitted unless the user or repository instructions request a PR. Report what changed, how to try it, which checks ran, and what remains unverified. If blocked, preserve partial work and explain what is needed to resume. Never claim an unrun check passed, merge, or deploy. 
5. If implemented based on a plan file, remove the plan file.