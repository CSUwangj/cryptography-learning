# Shared ticket loop

Use the ticket repository’s skill entry for its handoff guide, skill sources and
validation rules. Run commands in the ticket checkout.

The handoff document owns snapshot commands and review reporting. This workflow
does not authorize tracker writes, commits, pushes, merges or another ticket.

When preparing an invocation prompt, include only the ticket, authorization,
and per-run overrides or experiment variant. Read reusable workflow rules here
and acceptance criteria from their authoritative sources instead of copying them.

## Route the skills

Resolve these installed skills once and record their actual `SKILL.md` paths in
the execution note. Give each role only its applicable skills and references;
read their instructions, using file reads when the host has no Skill tool.
Search installed skills if a named skill is absent from discovery. If a required
skill remains unavailable, stop before the affected stage and identify it;
do not silently substitute another version or install new tooling.

| Role | Instructions |
| --- | --- |
| Coordinator | This skill; run `code-review` for each code-review stage |
| Implementer | `implement`; `tdd` for changes requiring a red test and for non-trivial logic |
| Pre-review and formal review | `code-review`, with independent Standards and Spec contexts |
| All roles | Caveman specified by the ticket repository at **lite**; plugin `ponytail:ponytail` at **full** |

Use the installed Ponytail plugin, not a different same-name skill. In omp,
resolve `skill://ponytail` to its source or read the maintainer-selected plugin
file directly. Record the actual path privately. Read manual skills such as
`implement` from their installed files if omitted from model discovery.
These are the maintainer-approved overrides within this loop:

- `implement` is the implementation-stage reference, including when its host
  permits only manual invocation. At its review step, return control to the
  coordinator, who runs `code-review`; stage instead of executing its commit step.
- The coordinator selects existing public test interfaces and records what each
  proves and misses. This satisfies the TDD seam gate without another question.
  Requirement conflicts, scope expansion and approval-required interface choices
  still need the maintainer. Expected results come from sources, not current code.
- `code-review` uses the packet's exact staged diff and explicit issue/decisions,
  not its default committed-range discovery. Preserve both axes in the repository
  report format. Smell heuristics are non-blocking unless an authorized contract
  or concrete defect justifies a blocker; they do not authorize extra refactoring.
- Caveman compresses communication, never requirements, negations, evidence or
  necessary progress updates. Persisted records remain normal English prose.
  Ponytail minimizes the complete solution, not acceptance scope or required checks.

Pass the resolved shared workflow and local skill paths, applicable overrides
and references to each delegated role.

Behavior-changing tickets use requirements review, implementation/TDD, pre-review,
then formal review. Requirements review is separate from both code-review stages
and does not replace them.
Pure documentation, comments or formatting use relevant checks and formal review,
without pre-review or artificial red tests. Classify by effects: configuration,
data and executable examples that change behavior take the behavior-changing path.

## Select models before delegation

Start a fresh execution session in the ticket checkout. Design discussions,
grilling and planning do not authorize implementation. Carry decisions forward
through the approved issue and decision records, not conversation history.
Use one ticket per execution session.

Use the maintainer's private routing approval for this checkout and the active
session preset, or explicit per-run selections. Installed models and project
settings alone are not approval. Keep provider names, endpoints, selectors and
runtime identities in private notes outside the checkout, never in repository
files, published issues or PRs. Never copy credentials into notes or prompts.

In omp, `daily` is the routine route. Use `engineering` for difficult implementation
or cross-module invariants. `design` is for decisions; for an approved high-risk
ticket start a separate `design` session with the `implementation_hard` main
model. Size alone does not change the route. Use this dispatch table:

| Stage | Agent | Model role |
| --- | --- | --- |
| Coordinator | Maintainer's current main session | `default` or approved main override |
| Acceptance map and plan | Coordinator if already on the plan route, otherwise `ticket-planner` | `plan` |
| Requirements review | `requirements-reviewer` | `requirements` |
| Implementation and ordinary repairs | `implementer` | `task` |
| Assigned checks and packet capture | `ticket-checker` | `smol` |
| Pre-review Standards and Spec | Two separate `pre-reviewer` instances | `pre_review` |
| Formal Standards and Spec | Two new `formal-reviewer` instances | `slow` |
| Dispute or recurring failure | Fresh `escalation-diagnostician` | `escalation` |
| Repair takeover | New `implementer` | `implementation_hard` |
| Unresolved technical diagnosis | Fresh `escalation-diagnostician` | `expert` |

Before implementation, check that the named agents are available, including both
review stages when required. Resolve their roles from the approved preset over
user settings. Compare with the active session's `cfg://modelRoles`, the actual
main session and any explicit override. A resumed session may retain its old
model and effort. Record stage, agent, role, preset, runner, exact selector and
effort separately from observed runtime identity. Mark unobservable facts unknown.

Dispatch named workers directly from the coordinator via `task`. Pass the role's
resolved `provider/model:effort` as the item's `model`, not an alias or prompt
text. Pinning prevents an authorization failure from switching to the parent
model. Do not add an intermediate supervisor or delegate from workers. Confirm
the actual route from host metadata when exposed. A platform permission review
is not a code review. If a selection is missing, a pin is rejected or the route
differs, stop the affected work and request the missing choice or hand off.
Never substitute another worker silently or approve your own work.

On other hosts, use explicitly approved equivalent independent contexts and
routes. Preserve the same stage boundaries, checks and evidence requirements.

## Coordinate with existing tools

Prefer completion notifications when the host supports them. For external CLI
work, use existing process waits in 30–60 second windows, bounded by the host's
limits. Avoid repeated one-second polls and unchanged log reads. Keep full logs
on disk; read new status or relevant excerpts for a failure, requested update or
completed handoff. Preserve meaningful progress updates without replaying logs.
Before each dispatch, record the stage, axis, owner, worker handle when known and
unique external result path in the execution note. Pass the note and result paths,
checkout, repository and subtree guidance, handoff guide and relevant skill paths
explicitly. Children must read them; do not assume they inherit the main context.
Read the named report on completion. Reuse a worker only for the same role and
axis on ordinary repairs or rechecks.

On resume or after compaction, reopen the exact external note, current packet
(if any) and named reports. Reconcile the checkout, base, snapshot, active jobs,
reported results, open decisions and repair counts before dispatch. Follow the
local recovery guide. Missing evidence stays pending; do not restart live work.
Use existing tools and `review_handoff.py`; do not add a general runner, scheduler
or automatic retry/fallback layer. Provider disconnects and permission-service
errors belong to the environment branch below, not the defect count.

When a check stalls, inspect its blocking child processes and owned resources
before retrying. Successful output does not prove process completion. Preserve
timeout and exit evidence; any lifecycle repair still needs to be within scope.

## Prepare the execution boundary

1. Confirm implementation is authorized and dependencies/human checkpoints are
   satisfied. Planning or review alone does not authorize implementation.
2. Choose one checkout and base SHA. Prefer the current checkout when clean;
   otherwise prepare isolation before editing. Preserve and classify unrelated
   work. Keep implementation, checks and review there through staged delivery;
   do not copy partially verified work between checkouts after a permission failure.
3. Write a short English execution note outside the checkout. Map each criterion
   to its authoritative source, public entry point, expected result and check.
   For an error-prone restriction, use the ticket repository's constrained-object,
   allowed-example and rejected-example format to distinguish wrong interpretations.
   Record test interfaces/coverage limits, reuse points, likely files, non-goals,
   accepted risks, selected skill paths/model mapping and every applicable issue
   and repository check, including full suites and currently unavailable checks.
4. Resolve ordinary local choices directly. For an unresolved requirement, cite
   the conflicting or missing sources and ask for the smallest decision. Persist
   approved changes in the proper authority before dependent work; obtain tracker
   publication permission if absent. An execution note is not a second specification.
5. For behavior-changing tickets, have the independent requirements reviewer
   derive expectations from the approved issue, decisions, contracts and non-goals
   before checking the note for conflicts, omissions and invented requirements. Record its
   verdict and open questions in the note before dispatching implementation.
   The reviewer identifies ambiguity; only the maintainer resolves product
   requirements. The reviewer does not add requirements or choose the
   implementation design. This is a requirements review, not a `code-review` run
   against an implementation diff.

Proceed when the note covers the ticket and no blocking decision remains.
Do not ask for another approval just because preparation has finished.

## Implement and capture

Give the implementer the checkout, base, issue, note and its selected skill paths.
When the ticket requires TDD, use one source-backed failing behavior test followed by
the smallest implementation per cycle. A launch, import or environment failure
is not a red behavior test. An already-passing case is existing coverage; record
it honestly and target a missing behavior rather than fabricating a failure.
Use existing test tools and agreed public interfaces, without speculative test
architecture. Run documentation examples using the files actually shown.

The coordinator owns validation and evidence. Assign routine checks and packet
capture to the checker. Keep checks with the coordinator or implementer when
required by the local guide or available permissions. Record the owner and
serialize packet writes; only the coordinator records formal reviews.
This includes the ticket's focused/full tests, typecheck, install/build, guide
examples and browser checks where applicable; these are not reserved for Formal review.
Use the host's normal permission flow for blocked commands. Assignment cannot
grant permissions or turn an unavailable check into a pass. Schedule dependency
installation outside review and browser runs so it cannot mutate their environment.

Run focused checks during development. Stage the candidate ticket files and
capture a packet with every applicable acceptance check before pre-review;
unfinished checks remain `not-run`. Apply the ticket repository's acceptance gates. Keep
command and cwd fixed across attempts and record
diagnostic variants separately. Stop editing while reviewers inspect that snapshot.
Only the currently assigned implementer edits ticket files. The coordinator
confirms delivery is finished, the packet exists and `verify` passes before any
review. Return missing files, unstaged fixes or stale evidence as delivery
problems, not code findings.

After pre-review repairs, run the required checks on the candidate for formal
review. Do not repeat unchanged passing checks merely for another review stage.
After any edit, create a new packet and rerun affected checks; justify unaffected
prior evidence under the handoff rules. Never copy old passing attempts into it.
Environment failures require honest limits and the normal permission flow.

## Diagnose uncertain check failures

Follow the local handoff guide where it specifies a diagnostic procedure.
Otherwise:

1. Preserve the first failed command, exit/timeout evidence and logs or browser
   traces. Classify the observed failure as an assertion, permission/launch error,
   timeout or unfinished process. A warning alone does not establish the cause.
2. Run heavyweight checks sequentially. Record pinned tool versions, worker count
   and permission context. Use the ticket repository's planner and acceptance
   rules. Resolve permission failures through the normal host flow.
3. When causality remains uncertain, compare target and base using complete
   checkouts, required fixtures and equivalent dependencies/settings. Keep the
   implementation checkout intact. Change one factor at a time where practical;
   record confounders when that is not possible.
4. Report what the evidence establishes: a base failure predates the change but
   does not prove every affected behavior is unchanged. A later pass preserves
   earlier failure history; focused success does not establish full acceptance coverage.
5. Stop when evidence identifies the cause or the specific remaining evidence gap.
   Rerun only to test a stated hypothesis or verify a correction. An unresolved
   required check remains incomplete under Deliver's exception rules; do not
   expand retries, application deadlines or task scope to obtain a passing run.

## Review and converge

The coordinator runs `code-review` in two stages for behavior changes: pre-review,
then formal review when no confirmed blockers remain. The escalation path
below may end pre-review early for escalation diagnosis. For each initial stage,
launch separate Standards and Spec agents directly with that stage's configuration;
no extra review-coordinator agent or recursive review loop. Run the axes in
parallel when slots permit, otherwise sequentially in independent contexts.
Keep implementation stopped throughout review. On repair rounds, resume the
reviewers to check findings and affected behavior; broaden coverage when edits warrant it.

Give reviewers the approved sources, exact packet, applicable guidance and this brief:

> Review only your assigned axis; do not spawn further reviewers. Verify the
> snapshot. Establish expected behavior from current authoritative
> sources before reading the diff or prior conclusions. Check constrained objects
> and allowed/rejected examples; tests and review agreement are not authority.
> Inspect the exact diff and connected code; reproduce key public behavior.
> Leave source, tests and requirements unchanged; temporary probes stay outside
> the checkout. Report stage/axis, source-backed expected and observed behavior,
> location and evidence, using the repository format. Verify the snapshot again
> at the end. Report verification limits separately from the code verdict.

Record each formal axis with the handoff document's `review` command. At dispatch
or restart, mark that axis pending; after return, record the actual verdict and
finding dispositions. An unreturned report stays pending; an unresolved dispute
stays disputed. Pre-review reports cannot supply formal-review entries.

Formal review starts in contexts independent of coordination, implementation,
pre-review and escalation diagnosis, covering the whole ticket, not only surviving
pre-review findings. A pre-review pass is not acceptance. The coordinator
reconciles reports with stable finding
IDs and preserves each axis; handle reports without making the maintainer relay them:

- Validate each blocker's source, scope and counterexample before repair. Return
  unsupported interpretations to the reviewer; record the assessment in the notes.
- Send confirmed defects to the implementer for the smallest fix and regression
  evidence. New packets and affected checks precede re-review.
- Keep an evidenced formal blocker open until resolved or withdrawn with evidence.
  Send unresolved factual disputes to an independent diagnostician. Record the
  evidence and return it to the assigned reviewer; neither a coordinator override
  nor a model vote clears a dispute. Only the maintainer resolves ambiguous or
  conflicting requirements before dependent edits.
- Leave optional suggestions unimplemented without separate authorization.
  Review stops when confirmed blockers are resolved; no finding quota or claim
  of exhausting every possible defect.

Pre-review may repeat while evidence shows progress and the ticket repository's
verification rules allow further investigation.
Use the existing finding notes to record changes and results, so renamed findings
or repeated opinions cannot masquerade as progress. Link related counterexamples
to the same source-backed rule and count its repair rounds across affected paths.

## When repairs stall or recur

Apply any repository verification stopping rule first. Trigger escalation when the same
confirmed blocker remains after two consecutive repair attempts without new evidence or improvement, or fixes repeatedly undo
each other. Also escalate when two repair rounds for the same authorized rule
are followed by another valid counterexample to that rule, even if each round
made partial progress. A new path or finding ID does not reset that count;
unrelated defects do not count toward it. First classify the cause against the
current requirement sources:

- **Requirement ambiguity or conflict:** pause that branch and ask the maintainer
  with sources and distinguishing examples. A stronger model may diagnose the
  ambiguity but cannot decide the missing product requirement or rewrite tests
  to choose an interpretation.
- **Unsupported finding:** withdraw/correct it with evidence; do not change code
  just to make reviewers agree.
- **Unavailable evidence/environment:** report the limitation and use the normal
  permission flow. Do not reinterpret it as a product defect or successful check.
- **Confirmed implementation failure:** dispatch one independent `escalation`
  diagnosis of the violated rule, connected paths and source-backed examples.
  Give it to the original implementer for repair and regression evidence, or
  transfer exclusive edit ownership to a fresh `implementation_hard` worker.
  If the technical cause remains unclear and the investigation budget permits,
  use `expert` once for a focused second opinion, unless already on that route.
  Diagnosis cannot expand scope, supply missing requirements or approve a fix.

Record the diagnosis and any takeover. All fixes remain within approved scope.
Once escalated repairs are verified, proceed to formal review without restarting
the low-cost pre-review loop. Diagnosis alone is not a formal acceptance verdict.
After takeover, assign formal review to other independent contexts, even when
they use the same model; an editing context cannot approve its own work.
If the same failure persists after this intervention without progress, stop and
ask the maintainer. New scope or unresolved requirements always require a decision.

## Deliver

Default completion requires `verify --require-passed --require-reviewed`, acceptance coverage
(including justified unaffected earlier evidence),
no remaining blockers, both formal-review axes completed, and required human
decisions recorded. If the maintainer explicitly accepts a verification gap,
record it under repository authority, use `verify --require-reviewed`, and report that
exception; do not label unavailable or unrun checks as passed. Without that
exception, incomplete evidence means incomplete delivery despite a review pass.

Deliver the staged files, base, current packet, finding dispositions, verification
status/limits and required Change Manifest. Identify excluded work and preserved
scratch checkouts. Keep role/round records in the existing notes; report actual
usage only when exposed, otherwise unknown. Do not infer cost savings from model
labels or create a separate metering system. Stop at staged delivery.
