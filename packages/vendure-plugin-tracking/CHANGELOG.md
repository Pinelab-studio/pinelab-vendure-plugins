# 2.2.0 (2026-12-29)

- Added ordered analytics job groups and support for multiple SQL setup statements.
- Added an optional timeout override for each analytics job group.

# 2.1.0 (2026-12-15)

- Added opt-in tracking for custom storefront events, with configurable retention.
- Added opt-in scheduled SQL jobs to refresh analytics tables.

# 2.0.0 (2026-12-12)

- Renamed `@pinelab/vendure-plugin-utm-tracker` to `@pinelab/vendure-plugin-tracking` and `UTMTrackerPlugin` to `TrackingPlugin`.
- Breaking: Move existing UTM configuration under `TrackingPlugin.init({ utm: { ... } })`. Existing UTM records and GraphQL operations are unchanged; no database migration is needed for the rename.

# 1.7.1 (2026-10-21)

- Hide UTM attribution when no attributed values exist.

# 1.7.0 (2026-09-16)

- Added optional client-ID (`clid`) tracking through the Shop and Admin APIs.
- Added `NoopAttribution` for collecting tracking parameters without attributing order value.
- Added a raw UTM Parameters table and titled the existing dashboard table UTM attribution.

# 1.6.0 (2026-07-21)

- Migrated to React Dashboard

# 1.5.0 (2026-08-05)

- Upgraded to Vendure 3.6.3

# 1.4.0 (2026-02-05)

- Upgraded to Vendure 3.5.3

# 1.3.1 (2026-01-06)

- Fix type error in `getCampaignDisplayName`
- Fixed typo in UI

# 1.3.0 (2026-01-06)

- Allow setting a custom display name for a campaign.

# 1.2.2 (2025-11-13)

- Documentation update

# 1.2.1 (2025-11-06)

- Updated official documentation URL

# 1.2.0 (2025-10-30)

- Added UI to view UTM parameters on the order detail page.
- Added U-Shaped Attribution model.
- Reversed orders of UTM parameters in API: Most recent parameters are now first.

# 1.1.1 (2025-10-27)

- Add `utm-util.js` file to the README.md

# 1.1.0 (2025-10-24)

- Allow adding bulk UTM parameters to an order, and de-duplicate parameters on the backend.
- Allow passing `connectedAt` date from client, because UTM parameters are saved on the client first

# 1.0.0 (2025-10-23)

- Initial release
