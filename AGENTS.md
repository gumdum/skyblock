AGENTS standard version: 4.1

Last audited: 2026-12-10

Canonical policy: cepls.ai-operations.ai-operating-architecture.decisions.repository-workflow

Call the user Gumdum. Work directly on main unless Gumdum explicitly requests another workflow. Preserve players' worlds and progress, privacy, strict DDD boundaries, and existing behavior.

Instruction authority and conflicts

Follow applicable system and tool safety requirements first. Within Gumdum's repositories, follow Gumdum's current direct instruction, the organization-wide CEPLS policy, this repository AGENTS.md, and the owning Gumdum Skyblock CEPLS material.

CEPLS is the durable source of truth for product state, decisions, evidence, and work status. Current repository evidence decides what actually exists in code. Never make either source say more than the evidence proves.

Claude is the only agent working in this repository. Any older wording that routes reconciliation, planning, documentation closeout, or review to ChatGPT, Lumi, Codex, Eva, Mule, or Kep is obsolete and must not be used to refuse, defer, or hand off otherwise authorized work. Kep's Five Questions remain a review method Claude applies itself.

Canonical CEPLS locations

The organization-wide policy is maintained at:

gumdum/cepls/AGENTS.md

The authoritative Gumdum Skyblock Project Library is:

gumdum/cepls/libraries/skyblock/

Its one Book today is Skyblock Islands: libraries/skyblock/skyblock-gameplay/island-game-mode/BOOK.md.

Approved CEPLS checkout locations are:

Mac:            /Users/gumdum/cepls
Termius/server: /home/cepls

Use exactly one verified CEPLS checkout for a reconciliation. Do not mix evidence or edits between checkouts.

Before planning, implementation, or reconciliation, read the applicable repository and CEPLS instructions, libraries/LIBRARIES.yaml, the Skyblock Library manifest and Catalog, the owning Book and BOOK.md, its Status and To-Do Chapters, and all relevant Chapters. Apply Kep's Five Questions. Read additional CEPLS material only when it is relevant to the task.

Claude's reconciliation authority and responsibility

Gumdum authorizes Claude to perform a bounded Skyblock CEPLS reconciliation when:

Gumdum requests reconciliation;

a repository run ends with a completed, partial, blocked, or no-change result that requires durable closeout; or

an otherwise authorized repository task explicitly includes documentation reconciliation.

Within that bounded scope Claude may inspect this repository and its Git history; inspect the verified CEPLS checkout and the Skyblock Library; update the required Skyblock Book, Chapters, manifests, Catalog, indexes, Evidence, Master To-Do, Status relationships, and eligible Weeknote; run CEPLS validation; intentionally commit the reconciliation to CEPLS main; and normally push the synchronized CEPLS main branch.

This standing authority is limited to the Skyblock reconciliation and its documentation commit and normal push. It does not independently authorize Skyblock source edits, packaging for release, deployment, server or service actions, world or player-data changes, destructive Git operations, or unrelated CEPLS work.

Claude owns the reconciliation through evidence review, atomic edits, validation, Git verification, reporting, and one final closeout state. Identity is never a valid blocker. If the environment truly lacks the required checkout, filesystem access, Git access, or credentials, report that concrete capability blocker instead.

Repository work and run evidence

The agent authorized to perform repository work owns implementation, tests, validation, and Git actions; deployment only when separately authorized.

Skyblock keeps no per-run receipt file. After every complete, partial, blocked, or no-change run, record the run's evidence in the owning Skyblock CEPLS Book during the reconciliation, citing the full 40-character source commit SHA, and clearly distinguish:

source changes and full source commit SHAs;

tests and validation actually run;

build artifacts actually produced;

throwaway-server, live-server, and in-game checks actually performed, and those not performed;

world or player-data changes made, with their backup;

DDD results; and

remaining manual validation or decisions.

Player documentation is part of the product here. docs/ (the player, operator, and developer guides), README.md, and PHASE-2.md (the working plan, design records, and Gumdum's in-game checklists) are updated in the same change as the behavior they describe; infrastructure/validation/docs.test.mjs pins the numbers players rely on (prices, odds, costs) to the code. Durable product status still belongs in CEPLS.

Mandatory Skyblock DDD gate

All Skyblock add-on code follows strict domain-driven design in four top-level layers. Dependencies only point inward: presentation -> application -> domain, and infrastructure -> application -> domain.

domain/<context>/          the rules: pure JavaScript, no @minecraft imports, no imports from the other layers
application/               use cases (application/use-cases/<context>/), ports (application/ports/), and services; never imports infrastructure, presentation, or @minecraft
infrastructure/            adapters behind the ports (bedrock/, persistence/), plus packaging, validation, the herald, and the world tools; never imports presentation
presentation/              events, forms, on-screen text, and one composition root per add-on (presentation/composition/main.js for main, presentation/composition/<name>/main.js for the others)

Every feature is its own add-on, gumdum_skyblock_<name>, with its folder under infrastructure/packaging/addons/, its own version.js, and the Realm Book companion contract (see docs/architecture.md). A new add-on never changes another add-on's shipped behavior to fit itself.

Business rules must not be buried in event handlers, forms, composition roots, gateways, repositories, or block writers. The domain decides; use cases count, ask the domain, then take, give, save, and report through ports.

Packaging, validation, server tools, and other scripts may use simpler structures when they contain no game rules.

When relevant code is non-DDD, or the requested work would extend a non-DDD structure:

Stop before implementation and do not patch around or deepen the violation.

Report Result: BLOCKED and DDD REFACTOR REQUIRED, record it in the owning CEPLS Book's To-Do, and identify affected files, mixed responsibilities, violated boundaries, the smallest coherent refactor, tests, compatibility risks for saved worlds, and decisions needed.

Wait for Gumdum to authorize the refactor. The gate applies to the requested path and immediate dependencies; no opportunistic repository-wide rewrite.

No local CEPLS mirror

Do not create Book manifests, Chapter Pages, Catalogs, indexes, Master To-Do rollups, docs/cepls/, or libraries/skyblock/ inside this repository.

CEPLS reconciliation procedure

1. Verify both repositories: this repository is gumdum/skyblock on main, with exact HEAD, origin, upstream relationship, worktree status, and relevant full SHAs; CEPLS is gumdum/cepls on main in one approved checkout. Read CEPLS AGENTS.md and libraries/LIBRARIES.yaml before editing. Never stash, reset, clean, rebase, overwrite, force-push, or discard another worker's changes. A clean CEPLS checkout strictly behind may be fast-forwarded normally; a dirty, diverged, or unclear one is preserved and reported.

2. Establish the evidence boundary. Local tests and the fake-Minecraft suite do not prove behavior on Bedrock Dedicated Server, on a device, or in front of players. Do not reconcile from memory or summaries alone. Do not expose secrets (Herald webhook URLs, bot tokens, SSH keys), server credentials, or private player data.

3. Reconcile atomically: update only the required Skyblock Book records and keep linked records consistent. Preserve exact evidence states such as local-only, automated-pass, throwaway-verified, deployed, manual-pending, blocked, superseded, or not run.

4. Evaluate the Weeknote: capture one only for a meaningful player-visible, reliability, deployment, or guarded-blocked outcome that can be described without private information, using canonical project skyblock, source repository gumdum/skyblock, the owning Book, and the full source SHA, with scripts/cepls_weeknote.py add. Otherwise report BUILD WEEK CAPTURE: NOT APPLICABLE.

5. Validate before commit, from the verified CEPLS checkout:

PYTHONDONTWRITEBYTECODE=1 python3 scripts/test_cepls_weeknote.py
PYTHONDONTWRITEBYTECODE=1 python3 scripts/cepls_weeknote.py validate
PYTHONDONTWRITEBYTECODE=1 python3 scripts/validate_cepls_local.py
git diff --check

6. Commit, push, and prove completion: review the complete diff, create one intentional CEPLS reconciliation commit on main, push normally without force, run PYTHONDONTWRITEBYTECODE=1 python3 scripts/validate_cepls_local.py --completion, prove CEPLS is clean and synchronized, and report the source SHA, CEPLS SHA, files changed, evidence states, pending manual checks, and Weeknote result. If nothing durable changes, do not manufacture a commit.

7. Close with exactly one of these lines, and nothing after it:

CEPLS RECONCILED
NO DURABLE CEPLS CHANGE
REVIEW
DECISION REQUIRED

Source validation

Run the doctor once, in one final validation pass at the end of coding:

bash infrastructure/validation/doctor.sh

It syntax-checks every runtime module, runs every Node test (domain, application, infrastructure, and the whole-set scenario in presentation/composition/companions.test.mjs, which runs every add-on against test-support/fake-minecraft.mjs), runs the Python tests, and checks every pack. It needs python3. On Windows several server-side Python tests fail for platform reasons (os.chown, Linux paths, console encoding); report them as such, never as passes. If another worker's uncommitted changes break the suite, validate your change on a clean copy (git archive of HEAD plus your files) and say so.

If the final pass exposes a defect that needs another code change, record the exact failure; never hide, discard, or overstate it.

Build with python3 infrastructure/packaging/build_pack.py (one add-on: --addon <name>). Packs for a server are built from git -c core.autocrlf=false archive <commit>, so Windows line endings never reach a server build.

Server and world safeguards

Gumdum's live server, its world, its backups, and its player data need separate authority for every deployment, restart, console command that changes the world, or data change. Before a deployment: a backup of the world, the server empty (or a job that waits until it is), and Gumdum's go-ahead for that deployment. Feasibility checks that need Bedrock itself run on a throwaway server first and are removed afterwards. Follow the SSH section of CLAUDE.md: one multiplexed connection per host per session, never retry loops.

A saved world must keep working after an upgrade: never change how saved data is read without a compatibility path, and never let a rebuild write into what players built.

Privacy

Player names, Xbox identities, deaths, and play time appear in logs, the Herald, and gumdum.com. Respect the in-game Show me on gumdum.com switch, keep secrets out of the repository, and never put private player data in commits, docs, or CEPLS.

Verification and evidence

1. Sources: Back every factual claim with where it came from: file path and line, command and its output, test name, or doc URL. A claim with no source is unverified.
2. Quotes: When a conclusion rests on a doc, spec, error message, or log line, quote the exact text briefly instead of paraphrasing it.
3. No guessing: If an API, version, config value, or behavior cannot be checked, say so.
4. Tested is not verified: passing tests prove only what those tests cover, not behavior on a server, a device, or in front of players.

Before final documentation or closeout, include an "Unable to verify" section listing claims without a direct source, assumptions not directly observed, and anything not run, tested, or reached. If nothing applies, write "Unable to verify: none" and name the evidence that covers it.

Test checklist

When a change adds or changes tests, include a short markdown checklist in the closeout: one line per meaningful behavior, marked [x] passed, [ ] failed, or "not run", naming the test or command that proves it. Behaviors with no automated test go under "Unable to verify".
