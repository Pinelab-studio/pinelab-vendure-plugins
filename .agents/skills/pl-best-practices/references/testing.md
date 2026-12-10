# Testing

A test should describe a guarantee that remains true after an internal refactor.

## Choose the boundary

- Use the project’s domain vocabulary. For user-facing behavior, prefer an integration or end-to-end test through the interface the user or client actually uses. Use focused unit tests for complex logic or cases a higher-level test cannot exercise clearly. Don’t repeat the same assertion at every level.
- Observe results through a public interface. For example, create a user through the API and retrieve it through the API; inspecting a database row would miss a broken read path. Don’t assert private state or the order of internal calls.
- Write one observable outcome at a time, not a batch of tests for imagined classes. Name the outcome, keep its setup visible, and use as many assertions as that outcome needs. Place helper definitions below the cases.

## Keep tests isolated

- Automated tests must not contact external platforms. Use an isolated test database and, if the project permits, a local test server. Put real connectivity checks in explicitly invoked manual scripts outside test discovery, not in `.spec.ts` or `.test.ts` files.
- Exercise your own classes and modules together rather than mocking internal collaborators. Inject external operations with narrow, typed interfaces, such as `getUser(id)`, instead of teaching a generic fetch mock how the application works. Replace external APIs and, when needed, the filesystem or other system boundaries.
- Control time, randomness, fixtures, and persistent state. Cases must run independently and in any order. Wait for an observable condition, never an arbitrary sleep.

## Make assertions independent

- Trace where the actual and expected values come from. Derive the expectation from the contract, a worked example, or a verified fixture—not a production constant, helper, or copy of the algorithm. For prices of 10 and 5, assert a total of 15.
- A snapshot records what happened, not what should happen. Verify its contents against the intended behavior before accepting or updating it.
- Ask which plausible bug the test would catch. If unsure, try a small behavior change in a disposable copy, leave the expectation unchanged, and run the focused test. If it stays green, inspect the inputs and assertion before claiming coverage.