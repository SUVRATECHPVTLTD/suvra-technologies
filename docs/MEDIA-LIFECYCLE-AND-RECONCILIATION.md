# Media Lifecycle & Reconciliation — Suvra Technologies

**Modules**: `workers/suvra-api/src/db/repositories/{storageQuotaRepository.ts,mediaRepository.ts}`, `workers/suvra-api/src/lib/media/reconciliationService.ts`, `workers/suvra-api/src/lib/media/cmsMediaBinding.ts`

---

## 1. Media Asset & Upload Session State Machines

### Upload Session (`media_upload_sessions.upload_status`)
- `initiated` -> `uploaded_quarantine` (verified binary written to `quarantine/...`) -> `completed` (promoted to final R2 key + D1 active quota committed)
- Error / cleanup transitions: `initiated | uploaded_quarantine` -> `failed` (size/checksum/structural/screening failure) | `expired` (TTL elapsed or reconciled) | `cancelled`

### Media Asset (`media_assets.lifecycle_status`)
```text
[quarantined] ──(complete promotion)──▶ [validated] ──(submit-review)──▶ [in_review] ──(Owner approve)──▶ [approved]
     │                                       │                                │                             │
     └──(validation/expiry)──▶ [rejected]    └────(Owner withdraw)────────────┴─────────────────────────────┼──▶ [withdrawn]
                                                                                                            │
                                                        (Owner delete: no legal_hold, no published CMS link)▼
                                                                                                    [delete_pending] ──▶ [deleted]
```

---

## 2. CMS Linking, Immediate Withdrawal & Client Authorization Rules

1. **Draft Binding (`cmsMediaBinding.ts`)**: Linking `mediaAssetId` in an article or case study draft requires `bucket_scope === 'public_cms'`, passed validation/screening, non-quarantined/non-withdrawn/non-deleted status, and valid `client_authorizations` if `is_client_authorized_project = 1`.
2. **CMS Approve & Publish Gate**: Article and case study `approve` and `publish` endpoints reject any linked `mediaAssetId` unless `lifecycle_status === 'approved'` (and client authorization remains `'verified'` and unexpired).
3. **Immediate Withdrawal & Revocation**:
   - `POST /api/admin/media/:id/withdraw` (`owner` only) transitions the asset to `'withdrawn'`.
   - `GET/HEAD /api/media/:assetId` evaluates asset status, CMS publication linkage, and `client_authorizations` validity on every request with `Cache-Control: no-store`. Withdrawing the asset, unpublishing the CMS entry, or revoking/expiring the client authorization immediately forces `404 NOT_FOUND` on `/api/media/:assetId` and omits `media` (`null`) on public `/api/articles*` & `/api/case-studies*`.

---

## 3. Atomic Quota Counters & Deletion Safeguards (`storageQuotaRepository.ts`, `mediaRepository.ts`)

Each scope (`public_cms`, `private_attachments`) maintains an independent counter row in `storage_usage_counters`:

- **Pre-Upload Atomic Reservation (`buildReserveQuotaStatement`)**: Executes a conditional `UPDATE` verifying both `(active_bytes + reserved_bytes + reserveBytes) <= maxBucketBytes` and `pending_session_count < maxPendingUploads`. When `changes() === 0`, initiation fails atomically with `409 CONFLICT` + `MEDIA_QUOTA_EXCEEDED` audit log without invoking R2.
- **Promotion & Release**: Promotion atomically adds measured `actualByteSize` to `active_bytes`, increments `active_object_count`, and decrements `reserved_bytes` / `pending_session_count`. Validation errors, malware quarantine, or expiry decrement reserved counters safely (`MAX(0, ...)`).
- **Safe Deletion (`deleteAssetSafely`)**:
  - Fails closed (`400 VALIDATION_ERROR` mapped from `PRECONDITION_FAILED`) if `legal_hold === 1` OR if `media_asset_id` is linked to any currently `published` article or case study revision.
  - Uses two-step coordination across D1 and R2 (which do not share a cross-engine transaction): sets `lifecycle_status = 'delete_pending'` with optimistic `version` fencing -> deletes both active and quarantine R2 keys -> finalizes `'deleted'`, records `MEDIA_DELETED`, and decrements `active_bytes` + `active_object_count`.

---

## 4. Bounded Reconciliation (`POST /api/admin/media/reconcile`)

Because D1 and R2 operations happen sequentially across separate storage systems, partial failures or abandoned upload sessions are cleaned up safely by the Owner-only bounded reconciliation service (`maxItemsPerBucket` `1..100`, default `50`, supporting `dryRun: true` by default or `dryRun: false`):

1. Scans expired `initiated` / `uploaded_quarantine` sessions (`expires_at <= nowIso`, bounded `LIMIT ?`), deletes orphan R2 quarantine objects, marks sessions `'expired'` (`RECONCILED_EXPIRED`), and moves unpromoted `quarantined` (`legal_hold = 0`) assets to `'rejected'`.
2. Finalizes stuck `delete_pending` records (`legal_hold = 0` and unlinked from published CMS content), removing remaining R2 objects and setting `'deleted'`.
3. Lists up to `maxItemsPerBucket` keys in R2 and flags/deletes keys unreferenced by non-deleted D1 `media_assets` or active `upload_sessions`.
4. Spot-checks active D1 asset keys via `bucket.head()` to surface any `missingR2ObjectAssetIds` discrepancy.
5. Recomputes authoritative `active_bytes`, `reserved_bytes`, `active_object_count`, and `pending_session_count` from `media_assets` & `media_upload_sessions`, updating `storage_usage_counters` + `last_reconciled_at` and logging `MEDIA_RECONCILIATION_EXECUTED`.
