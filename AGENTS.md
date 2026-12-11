AGENTS standard version: 4.1

Last audited: 2026-12-10

Repository: gumdum/skyblock

Branch: main

Canonical policy: cepls.ai-operations.ai-operating-architecture.decisions.repository-workflow

Call the user Gumdum. Work directly on main unless Gumdum explicitly requests another workflow. GitHub Actions must not run. Preserve production worlds, player data, privacy, strict DDD boundaries, and existing behavior.

Instruction authority and conflicts

Follow applicable system and tool safety requirements first. Within Gumdum's repositories, follow Gumdum's current direct instruction, the organization-wide CEPLS policy at gumdum/cepls/AGENTS.md, this repository AGENTS.md, and the owning Skyblock CEPLS material.

CEPLS is the durable source of truth for product state, decisions, evidence, and work status. Current repository and runtime evidence decide what actually exists in code and on the server. Never make either source say more than the evidence proves.

Agent

Claude is the only agent working in this repository. Claude owns planning, architecture, investigation, implementation, testing, validation, Git, packaging, authorized deployment and server operations, run evidence, and authorized CEPLS reconciliation and closeout. Any older wording that routes work to ChatGPT, Lumi, Eva, Codex, Mule, or Kep is obsolete and must not be used to refuse, defer, or hand off work. Kep's Five Questions remain a review method Claude applies itself.

Gumdum owns scope, authority, priority, acceptance, behavior, risk, policy, destructive actions, production authority, and exceptions. Claude may recommend a choice but may not authorize it for Gumdum.

Public repository and private details

This repository is public. AGENTS.md and CLAUDE.md are tracked (Gumdum, 2026-12-10), so they hold only rules that are safe to publish. Never commit a private instruction, host, address, path on a private machine, service or environment-file name, channel or account identifier, credential, token, or other operational detail.

Those details live in AGENTS.local.md at the root of each checkout that needs them. Git ignores it and it is never committed. When it exists, read it before server work; it adds facts, not authority, and this file wins where they differ.

Canonical CEPLS locations

The organization-wide policy is maintained at:

gumdum/cepls/AGENTS.md

The authoritative Skyblock Project Library is:

gumdum/cepls/libraries/skyblock/

Its owning Book is skyblock.skyblock-gameplay.island-game-mode at libraries/skyblock/skyblock-gameplay/island-game-mode/. Chapter 7 holds the evidence, Chapter 8 the open work, and Chapter 9 the status. Add Books there as the game mode grows rather than creating a second home.

Approved CEPLS checkout locations are:

Mac:            /Users/gumdum/cepls
Termius/server: /home/cepls

Use exactly one verified CEPLS checkout for a reconciliation. Do not mix evidence or edits between checkouts. Do not clone a second CEPLS copy on the server when /home/cepls exists. A checkout anywhere else is not approved: from it, return a PROPOSED, NOT APPLIED reconciliation instead.

Before planning or implementation, read the owning Skyblock Book's Chapter 9 Status and search its Chapter 8 To-Do for the items the task touches. Read libraries/LIBRARIES.yaml, the Skyblock Library manifest, Catalog, BOOK.md, and other Chapters only when the task depends on them or during a reconciliation. Never read a Chapter 7 Evidence file in full; search it or read its tail. Apply Kep's Five Questions yourself.

Repository scope

This repository has Skyblock-only product authority: the Minecraft Bedrock Skyblock game mode, in which every player receives their own islands in one shared void world; island allocation, generation, ownership, protection, visiting, and reset; its companion add-ons; Skyblock player facts; and fixed-target Skyblock packaging, release, server, validation, and evidence tooling.

It does not own SMP (gumdum/smp), Hardcore, Rebirth, Seedshift, Last Bell, Hardcore Chronicle lifecycle, Gumdum Laravel/web persistence, Realms tools, or BCC. Ideas proven elsewhere may inform Skyblock design, but code is reused only by an intentional copy into this repository, never by a runtime import from another Git repository. SMP, Hardcore, and their services, worlds, packs, and tooling are never touched from Skyblock work.

CEPLS reconciliation authority

Gumdum authorizes Claude to perform a bounded Skyblock CEPLS reconciliation when:

Gumdum requests reconciliation;

a repository run ends with a completed, partial, blocked, or no-change result that requires durable closeout; or

an otherwise authorized repository task explicitly includes documentation reconciliation.

Within that bounded scope Claude may inspect this repository and its Git history; inspect the verified CEPLS checkout and the Skyblock Library; update the required Skyblock Books, Chapters, manifests, Catalog, indexes, Evidence, Master To-Do, Status relationships, and eligible Weeknote; run CEPLS validation; intentionally commit the reconciliation to CEPLS main; and normally push the synchronized CEPLS main branch.

This standing authority is limited to the named Skyblock reconciliation and its documentation commit and normal push. It does not independently authorize Skyblock source edits, packaging, deployment, server or service actions, world or player-data mutation, destructive Git operations, or unrelated CEPLS work.

Use REVIEW only for genuine CEPLS librarian uncertainty about the official home, duplication, sufficiency, clarity, evidence, or relationships. Routine reconciliations with sufficient evidence must not be deferred. Identity is never a valid blocker; a missing checkout, filesystem access, Git access, or credentials is a concrete capability blocker to report.

Repository work and run evidence

This repository keeps no root codex-report.md. Do not create it, a variant of it, or any other per-run receipt file. Run evidence lives in the owning CEPLS Book and in the session's closing report.

Record each run's evidence in the session's closing report and in the commit evidence trailer below. At the next reconciliation, record it in the owning Skyblock CEPLS Book, normally its Chapter 7 Evidence and Chapter 8 To-Do, citing the full 40-character source commit SHA. Record exact evidence and clearly distinguish:

source changes and full 40-character source commit SHAs;

tests and validation actually run;

build or release artifacts actually produced;

throwaway-server, deployment, and runtime state actually observed;

client, device, multiplayer, or gameplay checks not performed;

world or player-data changes made, with their backup;

privacy, authorization, ownership, and DDD results; and

remaining manual validation or decisions.

Reconcile CEPLS in batches, not after every session. Perform the bounded Skyblock CEPLS reconciliation in the same session only when (a) Gumdum asks for it (for example "reconcile skyblock"); (b) the session packaged a release, deployed, installed packs, restarted a service, or changed a production world, player data, or server state; or (c) the session ends BLOCKED or with DDD REFACTOR REQUIRED that must be recorded in Chapter 8. A batched reconciliation covers every source commit since the last source SHA recorded in the owning Book, using the commit evidence trailers and Git history, and cites each full 40-character SHA. When a reconciliation runs, end the session report with exactly one of the four terminal states (CEPLS RECONCILED, NO DURABLE CEPLS CHANGE, REVIEW, DECISION REQUIRED). Any other session ends its report with the line CEPLS: deferred to the next batch reconciliation, and makes no CEPLS reads or edits beyond those above. Conversation and read-only analysis need neither.

Commit evidence trailer. Every source commit body ends with a short evidence trailer, so a later batched reconciliation can rebuild the run's evidence from Git alone:

Validation: <commands actually run and their results>
Artifacts: <packs or builds produced, or none>
Runtime: <deployment, server, or world state observed, or none>
Not checked: <client, device, multiplayer, gameplay, or other checks not performed>

Never put private details or private player data in a trailer.

Player documentation is part of the product. docs/ (the player, operator, and developer guides), README.md, and PHASE-2.md (the working plan, design records, and Gumdum's in-game checklists) are updated in the same change as the behavior they describe, within the task Gumdum authorized; infrastructure/validation/docs.test.mjs pins the numbers players rely on (prices, odds, costs) to the code. Durable product status still belongs in CEPLS.

Mandatory Skyblock DDD gate

All application and gameplay behavior follows strict DDD. Domain owns gameplay rules, invariants, policies, and state transitions, including island slot allocation, ownership, membership, protection decisions, reset rules, and prices. Application coordinates use cases through explicit ports. Infrastructure implements Bedrock, structure placement, chunk loading, persistence, filesystem, packaging, and server adapters. Presentation handles events, forms, commands, and player interaction. Dependencies point inward: presentation -> application -> domain, and infrastructure -> application -> domain.

domain/<context>/          the rules: pure JavaScript, no @minecraft imports, no imports from the other layers
application/               use cases (application/use-cases/<context>/), ports (application/ports/), and services; never imports infrastructure, presentation, or @minecraft
infrastructure/            adapters behind the ports (bedrock/, persistence/), plus packaging, validation, the herald, and the world tools; never imports presentation
presentation/              events, forms, on-screen text, and one composition root per add-on (presentation/composition/main.js for main, presentation/composition/<name>/main.js for the others)

Source lives only in these four folders at the repository root. Do not add other top-level source folders; docs/ holds documentation only. Every feature is its own add-on, gumdum_skyblock_<name>, with its folder under infrastructure/packaging/addons/<name>/ (addon.json naming its entry point), its own version.js, and the Realm Book companion contract (see docs/architecture.md). A new add-on never changes another add-on's shipped behavior to fit itself.

Domain rules stay out of Bedrock event handlers, forms, composition roots, runtime adapters, persistence adapters, packaging tools, and server helpers. The domain decides; use cases count, ask the domain, then take, give, save, and report through ports.

When relevant code is non-DDD, or the requested work would extend a non-DDD structure:

Stop before implementation and do not patch around or deepen the violation.

Report Result: BLOCKED and DDD REFACTOR REQUIRED in the session closeout and record it in the owning CEPLS Book's To-Do, identifying affected files, mixed responsibilities, violated boundaries, the smallest coherent refactor, tests, compatibility risks for saved worlds, and decisions needed.

Wait for Gumdum to authorize the refactor.

Pure relocation, performance-only changes inside an existing structure, validators, packaging, and fixed-target infrastructure may use DDD Assessment: NOT APPLICABLE when they introduce no product rule. Do not perform an opportunistic repository-wide rewrite. The gate applies to the requested path and immediate dependencies.

Gameplay and data boundaries

Gameplay remains local and offline capable. Add-ons do not send external HTTP, ship secrets, or write MySQL. Producer-side facts and mappings stay in Skyblock; Gumdum Laravel validates any imports and owns read-model persistence.

Island and structure placement must never write into chunks that are not loaded, and must never write into what players built. Island reset must not mass-clear blocks in a live world without a design Gumdum has approved. A saved world must keep working after an upgrade: never change how saved data is read without a compatibility path.

Player names, Xbox identities, deaths, and play time appear in logs, the Herald, and gumdum.com. Respect the in-game Show me on gumdum.com switch and never put private player data in commits, docs, or CEPLS.

Never commit worlds, mutable Bedrock data, generated deployment packs, bridge authentication or cache, raw exports, logs, backups, .env, credentials, tokens, private configuration, AGENTS.local.md, or generated artifacts.

No local CEPLS mirror

Do not create Book manifests, Chapter Pages, Catalogs, indexes, Master To-Do rollups, docs/cepls/, or libraries/skyblock/ inside this repository.

Git

Before mutation verify repository identity, branch, status, fetch, and ahead/behind. Do not create a branch or a pull request on your own initiative. Never stash, reset, clean, rebase, overwrite, force-push, or discard unrelated or another worker's changes; when other work is uncommitted in the same checkout, stage and commit only your own files.

Validation and build

Use lean, focused validation proportional to the touched code while working (node --check, focused node --test files). Before committing a change to anything that ships, run the doctor once as the final pass:

bash infrastructure/validation/doctor.sh

It syntax-checks every runtime module, runs every Node test (including the whole-set scenario in presentation/composition/companions.test.mjs, which runs every add-on against test-support/fake-minecraft.mjs), runs the Python tests, and checks every pack. It needs python3. On Windows several server-side Python tests fail for platform reasons (os.chown, Linux paths, console encoding); report them as such, never as passes. If another worker's uncommitted changes break the suite, validate your change on a clean copy (a git archive of HEAD plus your files) and say so. If the final pass exposes a defect, record the exact failure; never hide, discard, or overstate it. Never claim a test or validation that was not actually run.

Bump an add-on's version in its manifests and its version.js together; the pack check enforces it. Build with:

python3 infrastructure/packaging/build_pack.py              (every add-on and download; one add-on: --addon <name>)

Build release and deployment packs only from a clean main equal to origin/main, from git -c core.autocrlf=false archive <commit>, so Windows line endings never reach a server build. Each GitHub Release needs Gumdum's go-ahead.

Packaging, deployment, and server operations

Source preparation, packaging, deployment, service or server restart, pack installation, console commands that change the world, world/player/database mutation, and lifecycle operations are separate authorities. Never infer one from another. A single Gumdum instruction may grant several at once; execute each as its own step with its own evidence. Feasibility checks that need Bedrock itself run on a throwaway server first, which is removed afterwards.

Before installing packs on a production Skyblock server: confirm zero players (or queue a job that waits until there are none), stop the service cleanly, back up the world and its pack binding files, retire superseded pack trees to a matching rollback directory, install the staged trees with the server's established owner and permissions, rewrite the world binding files atomically, start the service, and verify the Pack Stack, the script load line, zero scripting errors, and the listeners from the server log. Record the backup path and SHA-256, installed directory names, binding versions, and startup evidence in the owning Book at the same-session reconciliation. Production upgrades follow this procedure rather than the public installer. Server specifics are in AGENTS.local.md; SSH follows CLAUDE.md (one multiplexed connection per host per session, never retry loops).

Verification and evidence

1. Sources: Back every factual claim with where it came from: file path and line, command and its output, test name, log line, or doc URL. A claim with no source is unverified.
2. Quotes: When a conclusion rests on a doc, spec, error message, or log line, quote the exact text briefly instead of paraphrasing it.
3. No guessing: If an API, version, config value, or behavior cannot be checked, say so.
4. Tested is not verified: passing tests prove only what those tests cover, not clients, devices, multiplayer, or production behavior. A build is not a deployment; a deployment is not manual acceptance.

Before final documentation or closeout, include an "Unable to verify" section listing claims made without a direct source, inferences not directly observed, and anything not run or reached. If nothing applies, write "Unable to verify: none" and name the evidence that covers it.

When a change adds or changes tests, include a short markdown checklist in the closeout: one line per meaningful behavior, marked [x] passed, [ ] failed, or "not run", naming the test or command that proves it. Behaviors with no automated test go under "Unable to verify".

CEPLS reconciliation procedure

1. Verify both repositories. Confirm this repository is gumdum/skyblock on main with exact HEAD, upstream relationship, worktree status, and the relevant full 40-character source SHAs. Confirm the CEPLS repository is gumdum/cepls on main in one approved checkout, read its AGENTS.md and libraries/LIBRARIES.yaml, and confirm its upstream relationship and divergence. A clean CEPLS checkout strictly behind origin may be fast-forwarded; a dirty or diverged one is preserved and reported.

2. Establish the evidence boundary. Verify the exact player-visible or operator-visible behavior, DDD result, tests, artifacts, deployment and runtime state, and checks not run. Local tests and the fake-Minecraft suite do not prove server, client, device, multiplayer, or gameplay outcomes. Do not reconcile from memory or summaries alone, and do not expose secrets, private details, or private player data.

3. Reconcile atomically. Update only the required Skyblock Books, Chapters, manifests, Catalog, indexes, Evidence, Master To-Do, Status relationships, and eligible Weeknote. Preserve exact evidence states (LOCAL SOURCE, LOCAL AUTOMATED, BUILD OR RELEASE ARTIFACT, DEPLOYED, RUNTIME VERIFIED, MANUAL VALIDATION: PENDING, BLOCKED, SUPERSEDED, NOT RUN, NOT APPLICABLE).

4. Evaluate the Weeknote. Capture one only for a meaningful player-visible, reliability, safety, or deployment outcome that can be described without private information, using the canonical project and presentation key registered for Skyblock, source repository gumdum/skyblock, the exact owning Book, and the full 40-character source SHA through scripts/cepls_weeknote.py add. Otherwise report BUILD WEEK CAPTURE: NOT APPLICABLE.

5. Validate before commit from the verified CEPLS checkout:

PYTHONDONTWRITEBYTECODE=1 python3 scripts/test_cepls_weeknote.py
PYTHONDONTWRITEBYTECODE=1 python3 scripts/cepls_weeknote.py validate
PYTHONDONTWRITEBYTECODE=1 python3 scripts/validate_cepls_local.py
git diff --check

6. Commit, push, and prove completion. Review the complete diff, create one intentional CEPLS reconciliation commit on main, push normally without force, run PYTHONDONTWRITEBYTECODE=1 python3 scripts/validate_cepls_local.py --completion, and report the Skyblock source SHA, CEPLS commit SHA, files changed, evidence states, pending manual checks, and Weeknote path/ID with ADDED, UPDATED, NOT APPLICABLE, or BLOCKED. If no durable CEPLS content needs to change, do not manufacture a commit.

7. Close with exactly one state: CEPLS RECONCILED, NO DURABLE CEPLS CHANGE, REVIEW, or DECISION REQUIRED. Do not add another trailing status, disclaimer, or handoff after the selected line.
