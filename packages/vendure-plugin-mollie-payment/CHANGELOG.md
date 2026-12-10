# Change Log

All notable changes to this project will be documented in this file.
See [Conventional Commits](https://conventionalcommits.org) for commit guidelines.

# 1.0.6 (2026-12-10)

- Prevent duplicate Mollie payments from repeated or concurrent webhooks and manual status synchronization.
- Settle existing authorized payments when Mollie reports them as paid, without recording another payment.

# 1.0.5 (2026-12-10)

- Republish via npm OIDC in CI.

# 1.0.4 (2026-12-10)

- Moved the Mollie plugin back to `@pinelab/vendure-plugin-mollie-payment` from `@vendure-community/mollie-plugin`.

## 1.0.3 (2026-11-11)

### Bug Fixes

* **mollie-plugin:** enforce consistent order access checks during payment status sync ([#70](https://github.com/vendurehq/community-plugins/pull/70))

## 1.0.2 (2026-10-28)

### Bug Fixes

* **mollie-plugin:** remove false positive error logs `... should be refunded` ([#49](https://github.com/vendurehq/community-plugins/pull/49))
* **mollie-plugin:** convert amounts with the MoneyStrategy precision ([#63](https://github.com/vendurehq/community-plugins/pull/63))

## 1.0.1 (2026-05-27)

### Bug Fixes

* **mollie-plugin:** wrap addPayment in transaction ([#33](https://github.com/vendurehq/community-plugins/pull/33))

## 1.0.0 (2026-03-30)

Initial release as `@vendure-community/mollie-plugin`, extracted from `@vendure/payments-plugin`.
Equivalent to the functionality in Vendure core v3.5.6, plus the following changes from the v3.6.0 development branch:

### Features

* **mollie-plugin:** add `syncMolliePaymentStatus` mutation for manual status sync when webhooks are delayed ([#4104](https://github.com/vendurehq/vendure/pull/4104))
* **mollie-plugin:** add `disableWebhookProcessing` plugin option ([#4104](https://github.com/vendurehq/vendure/pull/4104))
* **mollie-plugin:** allow overriding `immediateCapture` at plugin level ([#4142](https://github.com/vendurehq/vendure/pull/4142))

### Refactors

* **mollie-plugin:** rename `handleMollieStatusUpdate` to `handleMolliePaymentStatus` with improved order state handling ([#4104](https://github.com/vendurehq/vendure/pull/4104))
