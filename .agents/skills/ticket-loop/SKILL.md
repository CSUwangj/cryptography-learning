---
name: ticket-loop
description: Execute or resume one approved ticket through requirements review, implementation/TDD, applicable pre-review, independent formal review and fixes, ending with staged changes and verifiable evidence.
---

# Ticket loop

Coordinate one authorized ticket. Read repository and applicable subtree
`AGENTS.md`, [review-handoff.md](../../../docs/agents/review-handoff.md), and
the approved issue/decisions using [issue-tracker.md](../../../docs/agents/issue-tracker.md).

Follow the [shared ticket loop](../../../docs/agents/ticket-loop.md) with the
Web rules below. In omp, start from this checkout and resolve the
[private role routes](../../../docs/agents/ticket-loop.md#select-models-before-delegation)
before dispatch. On resume, recover the external checkpoint first.

- Use the repository [Caveman skill](../caveman/SKILL.md).
- Workflow policy changes take the behavior-changing path. Use TDD for executable
  behavior changes and non-trivial logic.
- Follow the handoff guide for [checkpoint recovery](../../../docs/agents/review-handoff.md#transfer-the-work)
  and give progress updates at least every 60 seconds during ongoing work.
- Prepare restrictions using the [specification template](../../../docs/agents/spec-template.md#restrictions-that-are-easy-to-misread).
  For teaching interactions and result, provenance or editing bindings, apply
  the [demo and execution-owner checks](../../../docs/agents/review-handoff.md#teaching-demos-and-execution-owners).
  The requirements reviewer derives expected behavior from the approved issue,
  decisions and contracts before reading the execution note or implementation conclusions.
- Before development, confirm the implementation child’s [local-check capability](../../../docs/agents/review-handoff.md#run-local-checks-across-worktrees)
  or assign validation to the coordinator. Record the result and owner in the
  external execution note. Follow the [development preview](../../../docs/agents/review-handoff.md#preview-checks-during-development)
  before running checks and whenever a new file category appears.
- Use the handoff guide for [staged evidence](../../../docs/agents/review-handoff.md#capture-a-staged-handoff),
  [failure diagnosis](../../../docs/agents/review-handoff.md#diagnose-uncertain-check-failures) and
  [verification scope and stopping](../../../docs/agents/review-handoff.md#verification-scope-and-stopping).
  Its investigation budget applies to repairs, rechecks and escalation. Report
  the remaining gap when the budget is exhausted.
