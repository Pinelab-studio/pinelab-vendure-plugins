# 2.3.1 (2026-12-04)

- Deprecated in favor of [@pinelab/vendure-plugin-order-integration](https://www.npmjs.com/package/@pinelab/vendure-plugin-order-integration).

# 2.3.0 (2026-10-25)

- The `fulfillSettledOrdersTask` only fulfills orders that have been synced to SendCloud. Orders that failed to sync stay in their current state, so they can be modified and synced again.
- Restored the `SENDCLOUD_NOTIFICATION` history entry type, so the history of orders synced by plugin versions <= 2.1.x can be queried again.
- Added a `Sync to SendCloud` action to the order detail page in the dashboard, to sync an order again.

# 2.2.1 (2026-10-23)

- Prevent Sendcloud job scheduling failures from causing unhandled promise rejections.

# 2.2.0 (2026-07-21)

- Moved configurations from DB into code

# 2.1.1 (2026-06-10)

- Made the number of job queue retries for syncing orders to SendCloud configurable via `maxRetries` plugin option (default: 10, previously hardcoded to 20).

# 2.1.0 (2026-08-05)

- Upgraded to Vendure 3.6.3

# 2.0.0 (2026-04-12)

- **Breaking**: Removed all webhook handling. Sendcloud is responsible for fulfillment.
- Added `fulfillSettledOrdersTask` scheduled task (opt-in) to fulfill settled orders to `Delivered` on a nightly basis.
- Orders are no longer automatically fulfilled on placement. They stay in `PaymentSettled` until the scheduled task runs to prevent misaligned stock in Vendure.

# 1.6.0 (2026-02-05)

- Upgraded to Vendure 3.5.3

# 1.5.3 (2025-11-13)

- Documentation update

# 1.5.2 (2025-11-06)

- Updated official documentation URL

# 1.5.1 (2025-09-15)

- Log existing fulfillments when items are already fulfilled

# 1.5.0 (2025-06-04)

- Upgrade to Vendure to 3.3.2

# 1.4.0 (2024-12-19)

- Update Vendure to 3.1.1

# 1.3.1 (2024-08-04)

- Update compatibility range (#480)

# 1.3.0 (2024-06-21)

- Updated Vendure to 2.2.6

# 1.2.4 (2024-06-13)

- Using util.inspect again to log the incoming webhook body

# 1.2.4 (2024-06-13)

- Check if incoming request is a Buffer or already parsed by other middleware

# 1.2.3 (2024-06-13)

- Log request body, instead of util.inspect

# 1.2.2 (2024-06-13)

- Added better logging for failing incoming webhooks

# 1.2.1 (2023-01-16)

- Correctly transition order to Delivered after it has been Shipped

# 1.2.0 (2023-11-16)

- Fulfill on order placement, to prevent stock levels going out of sync

# 1.1.0 (2023-10-24)

- Updated vendure to 2.1.1
