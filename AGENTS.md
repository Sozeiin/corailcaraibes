# Project rules

- Check-in/check-out inspection payloads are built only in `supabase/functions/_shared/checkinInspections.ts`; the read API and outgoing webhooks both use it so they never diverge.
- Outgoing webhooks are fired by DB triggers via `emit_outgoing_webhook` (pg_net, async, exceptions swallowed) so a delivery failure can never block finishing a form.
- Trigger → dispatcher calls authenticate with the internal token in `outgoing_webhook_internal` (service role only); app calls use the user's JWT and a staff-role check.
- Checkout checklists are often saved without `rental_id`; inspection lookup falls back to the boat's first checkout after the form's check-in and before the next check-in.
- Signed check-in/check-out dossiers are generated once per checklist and cached in private bucket `checklist-dossiers`; Marevo receives a 7-day signed link (`documents` / `dossier`) and must store the file itself.

- Managed intervention-part approval, reservation and stock movement are enforced atomically by PostgreSQL in maintenance_private; exposed RPCs are invoker wrappers, so callers cannot bypass role/base checks or double-decrement.
- Preserve intervention-part row identities when editing: approved or rejected managed rows are immutable, and only pending owned requests may be modified.
- Adding a stock location must reuse the persisted stock_items.product_id and refresh product and location queries; omitting that link creates a duplicate master via the legacy trigger.
- Stock master edits synchronize shared fields across locations through stock_private triggers; item-management guards enforce authorization and reject deletion of referenced locations to preserve history.
- The stock catalog (`stock_products`) is shared by all bases; `stock_items` holds only per-base quantity/location, and DB triggers re-copy catalog metadata so local writes can never erase photos or details.
- Catalog creation is gated by `catalog_creation_permissions` via `can_create_catalog_article()`; only Direction (including the super admin shown as Direction) writes grants, so the permission cannot be self-assigned.
- Scanner stock changes go through `adjust_catalog_stock` (base-scoped, idempotent per movement id, stock and history in one transaction).
- Check-in/check-out drafts are never auto-deleted and never overwritten by an empty form (`isEmpty` option of useFormPersistence); restore reads checklist items through a ref so a reload can't lose entries.
- Date-only values (`YYYY-MM-DD`) are written with `toDateOnlyString`/`getLocalDateString` and read with `parseDateOnly`/`formatDateSafe` from `src/lib/dateUtils.ts`; never `toISOString().split` or `new Date("YYYY-MM-DD")`, which shift the day across time zones.
- Base scoping goes through `src/lib/baseScope.ts` (`scopedBaseId`, `isBaseScopeReady`); Direction has an empty `user.baseId`, so writes take the base of the boat/item or `useWorkingBase()` — a raw `.eq('base_id', user.baseId)` breaks for Direction.
