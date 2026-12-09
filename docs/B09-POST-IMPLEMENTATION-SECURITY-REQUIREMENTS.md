# SUVRA TECHNOLOGIES — B09-R2 INDEPENDENT POST-IMPLEMENTATION SECURITY HARDENING

**Date:** 9 December 2026  
**Phase:** B09-R2 — Targeted Backup Security and Recovery Integrity Corrections  
**Policy:** ZERO-COST FIRST — SCALE ONLY WITH EXPLICIT OWNER APPROVAL

## 1. VERIFIED GITHUB BASELINE

Repository:

https://github.com/SUVRATECHPVTLTD/suvra-technologies

Independently inspected commit:

`500ae4fe42c6de1be93521c3549149f695d82579`

Commit message:

`feat(backup): implement encrypted off-site backups, integrity verification and safe disaster recovery`

GitHub Actions run:

https://github.com/SUVRATECHPVTLTD/suvra-technologies/actions/runs/48345055122

B09-R1 implementation has been synchronized successfully.

The existing 75-section B09-R1 specification remains authoritative:

`docs/B09-IMPLEMENTATION-REQUIREMENTS.md`

Independent source inspection identified remaining security and recovery-integrity deficiencies.

Do not restart B09.

Do not replace the completed backup architecture.

Perform only targeted corrections and required regression verification.

## 2. MANDATORY REQUIREMENTS PERSISTENCE

Before substantial implementation, save this complete B09-R2 prompt into:

`docs/B09-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md`

Create:

`docs/B09-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md`

Verify both files exist and contain actual requirements and checkpoint data.

Maintain the following workstreams:

- R2.1 — Historical authorization and restore reconciliation.
- R2.2 — Exclusive locking and concurrency safety.
- R2.3 — Bounded streaming and resource protection.
- R2.4 — Filesystem ownership and cleanup safety.
- R2.5 — Incremental backup integrity.
- R2.6 — Verification assurance correctness.
- R2.7 — Authenticated retention and pruning.
- R2.8 — Cost accounting and provider security.
- R2.9 — Regression tests and final acceptance.

Save checkpoints after each meaningful source change and actual test execution.

If interrupted by usage limits, resume from the first incomplete workstream.

## 3. P0 — HISTORICAL AUTHORIZATION RESTORE SAFETY

Inspect:

- tools/backup/src/reconcile.ts
- tools/backup/src/restore.ts
- tools/backup/src/types.ts
- Actual administrator identity schema.
- Client authorization schema.
- Privacy and legal-hold fields.
- Existing production JWT and RBAC behavior.

Confirmed deficiency:

The current reconciliation counts inactive and active administrators from the restored snapshot but does not establish that historically active identities remain authorized today.

An administrator deactivated after backup creation could remain active in an older restored database.

The same temporal problem applies to revoked client authorizations and privacy deletion requests.

Required correction:

- Separate historical snapshot integrity from current authorization validity.
- Keep restored environments isolated and non-serving by default.
- Disable restored administrative identities until explicitly reconciled against trusted current authorization evidence.
- Do not treat historical active identity status as current approval.
- Require explicit owner-controlled reauthorization before production access can be restored.
- Support a separately maintained authenticated security reconciliation ledger or equivalent trusted recovery input.
- Reconcile post-snapshot administrator deactivations.
- Reconcile post-snapshot client authorization revocations.
- Reconcile post-snapshot privacy erasure requests.
- Preserve legal holds.
- Prevent historical knowledge and case-study publication from bypassing current authorization.
- Preserve the AI kill-switch.
- Prevent automatic replay of historical notifications.
- Prevent stale transient operational state from becoming active.
- Do not invent real deletion records or administrator permissions.
- If current reconciliation evidence is unavailable, fail closed and report recovery activation blocked.

Perform synthetic tests simulating an administrator and client authorization revoked after backup creation.

Prove the older restored snapshot cannot silently restore their privileges.

Distinguish successful isolated data restoration from authorization to reopen production traffic.

## 4. P0 — EXCLUSIVE LOCKING AND CONCURRENT MUTATION SAFETY

Inspect:

`tools/backup/src/locking.ts`

Confirmed deficiency:

The existing lock uses O_CREAT | O_EXCL, but expired locks can be deleted based on TTL without establishing that their original owner has stopped operating.

Additionally, competing stale-lock recovery attempts can race.

Required correction:

- Ensure a live operation cannot lose exclusivity merely because its TTL expires.
- Implement a safe ownership and liveness strategy appropriate to the local runner.
- Use renewable ownership leases or an appropriate OS-backed locking mechanism.
- Prevent two processes from simultaneously recovering the same stale lock.
- Treat malformed or partially written lock metadata conservatively.
- Do not interpret a transiently empty lock file as automatically abandoned.
- Verify lock ownership before state mutation and destructive operations.
- Prevent an expired or superseded owner from continuing writes.
- Use a shared locking boundary for backup, verification state mutation, restore state mutation and pruning where applicable.
- Protect against lost updates to backup-state.json.
- Drain or cancel outstanding asynchronous operations before releasing the lock.
- Do not use Promise.all rejection as proof that all concurrent workers have stopped.
- Ensure initialization failures release acquired resources.
- Document future multi-host coordination limitations.

Add adversarial tests for:

- Long-running owner exceeding original TTL.
- Simultaneous stale-lock recovery.
- Malformed lock records.
- Owner crash.
- Concurrent backup and pruning.
- Concurrent verification and state updates.
- Failed parallel uploads with outstanding transfers.

## 5. P1 — ACTUAL BOUNDED STREAMING AND MEMORY SAFETY

Inspect:

- tools/backup/src/crypto.ts
- tools/backup/src/d1Snapshot.ts
- tools/backup/src/r2Source.ts
- tools/backup/src/orchestrator.ts
- tools/backup/src/storageLocal.ts
- tools/backup/src/storageOci.ts
- tools/backup/src/verify.ts
- tools/backup/src/restore.ts

Confirmed deficiency:

The existing encryption implementation divides payloads into chunks but receives complete Buffers, uses gzipSync and gunzipSync, accumulates encrypted/decrypted chunks and concatenates whole artifacts.

This is chunked encryption, not actual bounded streaming.

Required correction:

- Use bounded streaming or bounded temporary-file processing for database and media artifacts.
- Use asynchronous compression and decompression where appropriate.
- Avoid loading an entire R2 inventory's object content into memory simultaneously.
- Enforce source size limits before reading full artifacts.
- Bound per-artifact memory consumption.
- Bound aggregate transfer concurrency.
- Bound temporary disk consumption.
- Enforce maximum run duration.
- Implement cancellation and cleanup.
- Bound decrypted and decompressed output size.
- Reject oversized or malformed encryption envelopes.
- Enforce declared chunk-size limits during decryption.
- Authenticate relevant envelope metadata.
- Preserve chunk order, finality and scope binding.
- Maintain cryptographic compatibility with existing verified backup format where safe.
- If format changes are required, introduce an explicit version and compatibility policy.

Do not implement custom cryptographic primitives.

If an established safe streaming implementation is not feasible, impose explicit small artifact limits before allocation and report remaining scaling limitations honestly.

Add tests with large synthetic artifacts, oversized inputs, malformed chunk metadata and decompression expansion.

## 6. P1 — FILESYSTEM OWNERSHIP AND SECURE CLEANUP

Inspect:

`tools/backup/src/pathSafety.ts`

Confirmed deficiencies:

- existsSync before lstatSync can miss dangling symlinks.
- Restore target validation does not establish a strong operation-owned disposable directory boundary.
- zeroAndRemoveDir accepts arbitrary supplied paths without proving they were created by the current operation.
- Temporary-file overwrite can damage unrelated content through hard links.

Required correction:

- Detect symlinks using lstat directly, including dangling symlinks.
- Distinguish ENOENT from other filesystem errors.
- Reject unsafe symlink components.
- Protect against path replacement where supported by the platform.
- Establish operation-owned staging and restore directories.
- Validate canonical paths and directory ownership.
- Restrict cleanup to known operation-created directories.
- Use exclusive directory creation where practical.
- Reject unsafe hard-linked files before modification.
- Avoid recursive overwrite of untrusted filesystem content.
- Ensure failed restores cannot appear successfully completed.
- Prevent restoration into public, repository, credential, vault or ordinary development directories.
- Clean only authorized temporary artifacts.
- Retain restrictive file permissions.
- Document that deletion or overwrite does not guarantee physical erasure on SSD or copy-on-write storage.

Add traversal, dangling symlink, hard-link, path replacement and unauthorized cleanup tests.

## 7. P1 — INCREMENTAL BACKUP REUSE INTEGRITY

Inspect:

`tools/backup/src/orchestrator.ts`

Confirmed deficiency:

Existing deduplication reuse primarily checks the stored object's existence and expected ciphertext byte size using HEAD.

A corrupted artifact with unchanged size can satisfy these checks.

Required correction:

- Authenticate the referenced artifact identity and metadata.
- Validate reused encrypted artifacts against their expected ciphertext SHA-256.
- Verify authentication tags and expected scope when required.
- Bind reuse to a trusted verified manifest.
- Do not treat a successful HEAD request as sufficient proof of content integrity.
- Do not trust mutable dedupeIndex entries without validation.
- Detect missing, corrupted or substituted reused artifacts.
- Repair corrupted artifacts safely using new immutable artifact identifiers.
- Never overwrite an existing verified recovery point.
- Account for integrity-check reads in cost preflight.
- Preserve public/private scope separation.

Add a regression test that modifies a previously stored encrypted media artifact without changing its size.

The next backup must detect the corruption and must not mark the invalid reused object as verified.

## 8. P1 — VERIFICATION ASSURANCE STATE CORRECTNESS

Inspect:

- tools/backup/src/verify.ts
- tools/backup/src/orchestrator.ts
- tools/backup/src/restore.ts
- tools/backup/src/status.ts
- tools/backup/src/state.ts

Confirmed deficiencies:

The current backup pipeline verifies the uploaded manifest and D1 ciphertext, but comprehensive media verification is not established before assigning integrity_verified.

The verification implementation also permits shallow checks to contribute to integrity_verified and fully_recoverable states.

Required correction:

Define strict assurance boundaries:

### uploaded

All required artifact writes were confirmed, but full integrity verification is incomplete.

### shallow_checked

Manifest and artifact presence/metadata checks passed.

This is not full integrity verification.

### integrity_verified

All required encrypted artifacts have passed complete applicable checksum, authentication and consistency checks.

### restore_tested

A specific backup successfully completed an actual isolated restoration and data verification.

### fully_recoverable

All required integrity and restoration evidence exists for the same immutable recovery point under explicitly documented tested conditions.

Production reopening remains separately gated on current security reconciliation and owner approval.

Additional requirements:

- Do not upgrade assurance based solely on historical lastRestoreTestedAt.
- Bind verification evidence to exact immutable manifest identity.
- Invalidate previous assurance when later corruption is detected.
- Detect and report missing media artifacts.
- Prevent an incomplete backup from becoming verified through shallow checks.
- Preserve explicit failed and incomplete states.
- Verify database schema and row fingerprints.
- Verify expected object inventory.
- Ensure restore verification checks actual source-versus-restored records.
- If security reconciliation is bypassed for forensic inspection, do not classify the result as production-recoverable.

Add tests proving same-size media corruption, missing objects, shallow checks and stale restore receipts cannot produce false recoverability claims.

## 9. P1 — AUTHENTICATED RETENTION AND SAFE PRUNING

Inspect:

`tools/backup/src/retention.ts`

The existing retention implementation calculates retained references primarily from local operational state.

Required correction:

- Treat mutable operational state as an index, not the sole authority for destructive deletion.
- Authenticate retained backup manifests.
- Reconstruct or cross-check retained artifact references.
- Fail closed if required retained manifests cannot be verified.
- Protect the latest actually verified recoverable backup.
- Protect all legal and incident holds.
- Prevent deletion of artifacts referenced by retained manifests.
- Prevent deletion during concurrent backup creation or verification.
- Validate the plan again immediately before executing destructive operations.
- Bind authorization to the exact validated deletion plan.
- Limit deletion batches.
- Preserve unrelated destination objects.
- Handle partial deletion and interruption safely.
- Do not report every candidate backup as deleted when only a subset was removed.
- Update operational state only according to confirmed deletion results.
- Account for all deletion operations.
- Keep remote retention enforcement disabled.

Add tests for corrupted operational indexes, missing manifests, shared references, stale plans, partial deletion and concurrent pruning.

## 10. P1 — COST ACCOUNTING AND EXECUTION-TIME HARD CEILINGS

Inspect:

- tools/backup/src/costPreflight.ts
- tools/backup/src/orchestrator.ts
- tools/backup/src/state.ts
- tools/backup/src/storageOci.ts
- tools/backup/src/r2Source.ts
- tools/backup/src/d1RemoteExport.ts

Confirmed deficiencies:

Existing cost preflight relies on estimated upload bytes, estimated request counts and percentage headroom.

Some source scanning, destination listing and HEAD operations occur before preflight.

Skipped or failed execution paths may not reliably account for all attempted operations.

Required correction:

- Apply an initial authorization and budget gate before remote network operations.
- Account for every attempted provider request, including failed attempts and retries.
- Include discovery, listing, pagination, HEAD, export polling, downloads, verification and deletion.
- Persist operation reservations or counters before dispatch where appropriate.
- Reconcile crash and interrupted execution conservatively.
- Enforce hard ceilings during execution, not only estimated preflight.
- Validate all numeric estimates for finite nonnegative values.
- Include encryption overhead and temporary overlap.
- Prevent concurrent budget bypass.
- Separate local simulated usage from real provider usage.
- Do not interpret local counters as authoritative account-wide billing evidence.
- Keep remote execution blocked until reliable provider eligibility and usage evidence exists.

Preserve internal ceilings:

- 10,000,000,000 bytes backup storage.
- 25,000 monthly OCI backup operations.
- 256 MiB maximum default backup run, unless explicitly reduced for safety.
- 2,000 objects maximum default per run.
- 70% warning.
- 90% critical warning.

Do not increase approved ceilings to make tests pass.

Add tests for skipped runs, exhausted request budgets, unexpected retry consumption, invalid estimates and interrupted accounting.

## 11. P1 — REMOTE ADAPTER SECURITY BOUNDARIES

Inspect:

- tools/backup/src/config.ts
- tools/backup/src/storageOci.ts
- tools/backup/src/r2Source.ts
- tools/backup/src/d1RemoteExport.ts

Verify and strengthen:

- Strict execution-mode separation.
- Remote disabled defaults.
- Simulation restricted to controlled local endpoints.
- Exact provider hostname validation.
- HTTPS enforcement outside explicit local simulation.
- Redirect handling and destination revalidation.
- Prevention of credential forwarding to unexpected redirect targets.
- DNS and private-address restrictions where applicable.
- Bounded response size.
- Request deadlines and cancellation.
- Bounded retry attempts.
- Safe XML and JSON response parsing.
- Pagination termination and repeated-token detection.
- Authenticated upload and download behavior.
- Safe handling of uncertain upload completion.

Do not treat suffix matching alone as comprehensive SSRF protection.

Do not perform actual remote provider requests.

Use controlled synthetic protocol fixtures.

Document provider behavior that cannot be verified locally.

## 12. P1 — ACTUAL RESTORE RECOVERABILITY

Verify that the restored database and media artifacts can be used by an isolated instance of the actual application.

Do not treat a SQLite file and a directory of media objects as sufficient evidence of complete application recovery.

Required:

- Restore into disposable D1-compatible persistence using a supported method.
- Restore media through actual isolated R2-compatible storage integration where feasible.
- Start the existing backend against the restored environment.
- Verify protected and public read behavior with activation flags appropriately disabled.
- Verify expected schema and business records.
- Verify private attachments remain inaccessible without authorization.
- Verify revoked identities and publications remain blocked.
- Verify restored unsafe or withdrawn media cannot become publicly available.
- Verify all required object references.
- Record actual recovery duration.

If direct local application rehydration is unsupported, document the precise limitation and do not claim application-level disaster recovery has been demonstrated.

## 13. P2 — DEFAULT DEVELOPMENT DATA PRESERVATION

The previous completion report stated:

`exists=false, files=0`

for the default .wrangler/state invariance sentinel.

This proves no default directory was created in that test, but does not establish preservation of a populated default development database.

Add a synthetic populated protected-state test.

Verify:

- Existing database contents remain unchanged.
- Existing R2 objects remain unchanged.
- Backup testing does not target normal development persistence.
- Restore testing does not overwrite protected state.
- Cleanup cannot delete protected state.

Do not create destructive tests against real developer records.

Use an isolated workspace or injected protected-state fixture.

## 14. P2 — DEPENDENCY AND CI SECURITY

Inspect actual dependency graphs and CI execution.

Previously reported development advisories:

- esbuild@0.18.20.
- esbuild@0.25.12.
- esbuild@0.28.2.
- ws@8.21.0.

Verify whether these are genuinely affected versions.

Record exact advisory references and dependency chains.

Do not assume all esbuild versions share the same vulnerability.

Apply only compatible tested fixes.

Preserve the existing four CI jobs.

Extend backup CI with targeted security regression tests.

Do not silently suppress failed security tests or unresolved advisories.

## 15. ADMIN BACKUP STATUS AND REQUIREMENTS TRACEABILITY

Review all original 75 B09-R1 sections.

Confirm whether Section 42, Owner-only backup readiness visibility, has been fully implemented.

The previous report did not establish an actual Admin Console backup-status integration.

If a justified minimal integration is required:

- Implement read-only Owner-authorized backup readiness.
- Display honest unconfigured status when no authenticated status source exists.
- Do not fabricate backup health metrics.
- Do not expose raw encrypted artifacts.
- Do not expose restore controls to browsers.
- Do not give Editor users access to protected operational metadata.

If deferred, explicitly identify the requirement and reason rather than claiming it is completed.

Create a traceability matrix mapping all 75 B09-R1 sections to actual files, tests, documentation or documented limitations.

## 16. MANDATORY SECURITY REGRESSION TESTS

Add targeted tests covering at least:

1. Post-snapshot administrator deactivation.
2. Post-snapshot client authorization revocation.
3. Missing current reconciliation evidence.
4. Long-running active lock beyond TTL.
5. Concurrent stale-lock recovery.
6. Concurrent backup and pruning.
7. Outstanding transfer cleanup after failure.
8. Oversized artifact rejection.
9. Bounded decompression.
10. Malformed encryption envelope.
11. Dangling symlink rejection.
12. Hard-link cleanup protection.
13. Unauthorized cleanup target rejection.
14. Same-size ciphertext corruption.
15. Corrupted incremental backup reuse.
16. Missing required media.
17. Shallow verification cannot establish full integrity.
18. Stale restore receipt rejection.
19. Corrupted retained-manifest handling.
20. Shared artifact retention.
21. Interrupted pruning.
22. Budget exhaustion before provider requests.
23. Failed and retried request accounting.
24. Remote redirect security.
25. Populated protected-state preservation.
26. Actual isolated application restoration.

Execute real tests.

Do not count documentation-only assertions as successful security tests.

## 17. PRESERVE ALL EXISTING ENGINEERING WORK

Preserve:

- B01–B08-R3 implementation.
- Existing Admin Console modules.
- Public website branding.
- All 58 public routes.
- All 53 baseline SEO-eligible URLs.
- Root Worker name www.
- Native single-page-application fallback.
- Separate dist/ and dist-admin/.
- Isolated backup tooling.
- Existing six database migrations.
- Granular RBAC.
- Existing API response validation.
- B08-R3 session and E2E isolation safeguards.
- Existing AI security controls.

Maintain:

- Maximum 500 AI requests per day.
- Maximum 8,000 conservatively accounted Neurons per day.
- All production activation flags disabled.
- Real Workers AI disabled.
- Remote backup operations disabled.
- Actual scheduling disabled.
- Remote retention disabled.

Do not recreate _redirects.

## 18. COMPLETE REGRESSION VERIFICATION

Execute actual applicable checks:

- Backup tooling typecheck.
- All existing backup automated tests.
- New B09-R2 targeted security tests.
- All 30 original B09 E2E scenarios.
- Additional B09-R2 E2E scenarios.
- Real encrypted backup creation.
- Deep artifact verification.
- Disposable application restore.
- Retention dry-run.
- Safe local pruning tests.
- Remote protocol simulation.
- Populated protected-state preservation.
- Worker typecheck and tests.
- Admin typecheck and tests.
- Root typecheck and tests.
- B04–B08 E2E regressions.
- All 58 public routes.
- Clean production builds.
- Four Wrangler dry-runs.
- Dependency audits.
- Artifact confidentiality checks.

Historical reported baseline:

- Worker: 93 tests.
- Admin: 19 tests.
- Root: 23 tests.
- Backup: 12 tests.
- B09: 30 E2E scenarios.
- B04: 11/11.
- B05: 9/9.
- B06: 7/7.
- B07: 6/6.
- B08: 18 assertion groups.
- Browser: 58/58 routes.

Report actual new counts and results.

## 19. REQUIRED DOCUMENTATION

Create or update:

- docs/B09-POST-IMPLEMENTATION-SECURITY-REQUIREMENTS.md
- docs/B09-POST-IMPLEMENTATION-AUDIT-CHECKPOINT.md
- docs/B09-POST-IMPLEMENTATION-SECURITY-AUDIT-REPORT.md
- docs/B09-BACKEND-IMPLEMENTATION-CHECKPOINT.md
- docs/B09-TEST-EXECUTION-REPORT.md
- docs/BACKUP-THREAT-MODEL.md
- docs/BACKUP-RESTORE-VERIFICATION-REPORT.md
- docs/BACKUP-RETENTION-AND-COST-CONTROL.md
- docs/BACKUP-PRODUCTION-ACTIVATION-CHECKLIST.md
- docs/DISASTER-RECOVERY-RUNBOOK.md

Record actual evidence and remaining limitations.

Keep documents and temporary artifacts outside public builds.

## 20. GITHUB SYNCHRONIZATION AND STOP CONDITIONS

Do not automatically push or merge.

Do not deploy remotely.

Do not provision Cloudflare or OCI resources.

Do not transfer real customer data.

Do not execute real remote backups.

Do not activate actual backup scheduling.

Do not activate paid services.

Do not begin B10.

Suggested commit message:

`fix(backup): harden recovery authorization, integrity verification, locking and retention safety`

## 21. FINAL B09-R2 ACCEPTANCE REPORT

Return one factual consolidated report containing:

1. Verified starting baseline.
2. Confirmed independent audit findings.
3. R2.1–R2.9 completion matrix.
4. Actual source corrections.
5. Historical authorization reconciliation evidence.
6. Exclusive lock and concurrent mutation safety.
7. Resource and memory bounds.
8. Filesystem safety evidence.
9. Incremental backup corruption detection.
10. Accurate verification assurance transitions.
11. Authenticated retention and pruning evidence.
12. Execution-time budget enforcement.
13. Remote adapter security evidence.
14. Actual isolated application recovery evidence.
15. Populated protected-state preservation.
16. Owner-only Admin backup status disposition.
17. Complete 75-section traceability.
18. Actual targeted security test results.
19. Complete regression results.
20. Dependency audit results.
21. Public/Admin/backup artifact isolation.
22. Remaining production limitations.
23. Updated documentation and checkpoints.
24. GitHub synchronization readiness.

Final verdict must be:

READY FOR OWNER-REVIEWED GITHUB SYNCHRONIZATION

or:

NOT READY — REMAINING BLOCKERS

Do not claim successful verification of unexecuted tests.

## 22. FINAL EXECUTION DIRECTIVE

Persist this complete 22-section B09-R2 specification before implementation.

Inspect current source against independently identified deficiencies.

Preserve completed B09-R1 functionality.

Apply targeted security corrections.

Continuously save implementation checkpoints.

Complete actual security regression tests.

Return the consolidated B09-R2 completion report.

Do not restart B09-R1.

Do not begin B10.

**BEGIN B09-R2 TARGETED SECURITY HARDENING NOW.**
