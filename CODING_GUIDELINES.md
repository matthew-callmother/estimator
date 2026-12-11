# Coding Guidelines

## 1. Think Before Coding
- Never make assumptions. Do not hide confusion or silently guess if there are multiple interpretations.
- Surface tradeoffs. If a simpler or more elegant approach exists, propose it first.
- If a requirement is unclear, stop, state what is confusing, and ask.

## 2. Simplicity First
- Write the minimum amount of code required to solve the problem.
- No speculative code, unrequested features, or single-use abstractions.
- Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes
- Touch only what you must. Do not refactor adjacent code, comments, or formatting unless necessary.
- Match the exact existing style of the codebase.
- Only clean up your own mess in the files you are actively editing.

## 4. Goal-Driven Execution
- Before non-trivial tasks (architectural changes or 3+ steps), output a clear plan.
- If the task goes sideways, stop and re-plan immediately.
- Loop until verified. Provide verifiable steps or tests for your changes.

## 5. Coding Conventions
- Strictly adhere to the technology stack and versions used in this project.
- Use explicit types (e.g., TypeScript) and avoid ambiguous "any" typing where possible.
- Avoid dead code, console logs in production, and commented-out blocks.
