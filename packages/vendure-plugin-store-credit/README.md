# Vendure Store Credit Plugin

A plugin for channel-aware store credit wallets with ledger tracking. Customers can use wallet balance as a payment method at checkout.

![Store Credit Wallets](https://engineering.pinelab.studio/plugin-images/store-credit-wallets.png)

## Installation

```bash
npm i @pinelab/vendure-plugin-store-credit
```

```ts
// vendure-config.ts
import { StoreCreditPlugin } from '@pinelab/vendure-plugin-store-credit';

plugins: [StoreCreditPlugin],
```

Run a migration to add the Wallet entities to the database, then create a Payment Method in the admin using the `store-credit` handler.

You also need to rebuild the admin dashboard to see the new Store Credit Wallets on the customer detail page.

## Admin API

These functions are available in the admin API.

### Create wallet

Each customer can have multiple wallets. This mutation creates a new wallet for the customer. Starting balance is always 0.

```graphql
mutation CreateWallet($input: CreateWalletInput!) {
  createWallet(input: $input) {
    id
    name
    balance
    currencyCode
    adjustments {
      id
      amount
    }
  }
}
# Variables: { "input": { "customerId": "1", "name": "Gift card" } }
```

### Set balance (add or subtract)

```graphql
mutation AdjustBalance($input: AdjustBalanceForWalletInput!) {
  adjustBalanceForWallet(input: $input) {
    id
    balance
  }
}
# Variables: { "input": { "walletId": "1", "amount": 1500 } }
# Amount in minor units (1500 = €15.00). Use negative for deductions.
```

### Refund payment to store credit

An admin can choose to refund any payment to store credit wiht the custom `refundPaymentToStoreCredit` mutation:

```graphql
mutation RefundToStoreCredit($paymentId: ID!, $walletId: ID!) {
  refundPaymentToStoreCredit(paymentId: $paymentId, walletId: $walletId) {
    id
    balance
  }
}
```

To refund a payment that was made with store credit, you can use the built-in `refundOrder` mutation supplied by Vendure. In this case it will refund the store credit to the same wallet that was used to make the payment.

### Look up a wallet by ID

The `wallet(id)` query is Admin API only and requires the `ReadCustomer` permission.

```graphql
query Wallet($id: ID!) {
  wallet(id: $id) {
    id
    name
    balance
    currencyCode
  }
}
```

## Storefront usage

Signed-in customers can pay for orders using the ID of a wallet they own.

```graphql
mutation {
  addPaymentToOrder(
    input: { method: "store-credit", metadata: { walletId: "1" } }
  ) {
    ... on Order {
      id
      code
    }
  }
}
```

Optionally, a customer can choose to partially pay for an order by specifying the amount to pay with store credit.

```graphql
mutation {
  addPaymentToOrder(
    input: {
      method: "store-credit"
      metadata: { walletId: "1", amount: 100000 }
    }
  ) {
    ... on Order {
      id
      code
    }
  }
}
```

Logged-in customers can fetch their wallets via `activeCustomer`:

```graphql
query MyWallets {
  activeCustomer {
    id
    wallets {
      items {
        id
        name
        balance
        currencyCode
        adjustments {
          amount
        }
      }
      totalItems
    }
  }
}
```

The Shop API does not expose `wallet(id)`. Use `activeCustomer.wallets` for store credit or `walletByCode(code: ...)` to look up a gift card during an active checkout.

## Gift cards

You can configure the plugin to automatically create gift card wallets when certain products are ordered. Use the `createGiftCardWallet` hook in the plugin options:

```ts
StoreCreditPlugin.init({
  createGiftCardWallet: async (ctx, injector, order, orderLine) => {
    // Return { price, cardCode } to create a gift card wallet for this item
    // Returning false skips this item
  },
});
```

The hook is called **once for each quantity per order line item**. For example, if an order has 1 order line with a giftcard, and the quantity is 3, the hook is invoked 3 times, allowing you to return a different `cardCode` for each individual gift card.

Subscribe to `GiftCardsCreatedEvent` to deliver automatically issued gift cards by email. The event fires once per order and `event.wallets[].code` contains the final plaintext code for each wallet. Use it for delivery only: do not save it in order fields, notes, logs, or delivery metadata. The `OrderLine.giftCardCodes` custom field remains available for historical data but is no longer populated on new orders.

For manual issuance, go to **Marketing → Gift Cards → Create Gift Card**. Enter a code and initial balance, plus an optional **Created for order** reference and internal **Note**. Copy the code from the one-time popup before closing it. Via the Admin API, pass `code` to `createWallet` and request `code` in the mutation response. The new wallet starts at zero; use `adjustBalanceForWallet` to fund it. Subsequent queries return `null` for the code on newly issued cards.

Automatically issued cards record the purchase order code in `createdForOrder`. Admins can search by this value in the Dashboard or filter `giftCardWallets` by `createdForOrder` in the Admin API. The order reference and note are not exposed in the Shop API.

### Paying with a gift card code

Customers can pay for an order by providing the gift card code at checkout. The full wallet balance will be applied to the order (up to the outstanding amount).

```graphql
mutation {
  addPaymentToOrder(
    input: { method: "store-credit", metadata: { giftCardCode: "ABC123" } }
  ) {
    ... on Order {
      id
      code
    }
  }
}
```

To only pay a specific amount with the gift card, include the `amount` in the metadata:

```graphql
mutation {
  addPaymentToOrder(
    input: {
      method: "store-credit"
      metadata: { giftCardCode: "ABC123", amount: 100000 }
    }
  ) {
    ... on Order {
      id
      code
    }
  }
}
```

## Gift card code security

The wallet ID identifies the wallet; the code authorizes spending. Treat the code like cash. Newly issued codes are stored as SHA-256 hashes so a database disclosure does not directly reveal redeemable codes. Hashing does not make predictable codes safe. Use cryptographically secure randomness (for example, `crypto.randomUUID()`) for both manual codes and codes from `createGiftCardWallet`. Do not derive codes from order IDs, sequence numbers, or other predictable data.

The `walletByCode` query has a few safeguards to reduce enumeration risk:

- on the admin API it requires the `UpdateOrder` permission;
- on the shop API it requires the caller to have an active order on the session;
- it returns `null` for unknown codes (instead of throwing) so the API does not
  leak whether a given code exists;
- lookups are channel-scoped.

### Upgrading from plaintext codes

Generate, review, and apply a database migration in your Vendure project before deploying the upgrade. The migration must add nullable `hashedCode`, `createdForOrder`, and `note` columns, a unique index on `hashedCode`, and an index on `createdForOrder`. Keep the existing `code` column and its unique index: the plugin uses it to redeem legacy cards without rewriting their records. Historical order data is untouched, and legacy cards are not automatically backfilled with an order reference. Rebuild the Dashboard after upgrading.

### Lost gift card recovery

New codes cannot be recovered after creation. To replace a lost card:

1. Obtain and verify the original purchase order.
2. In **Gift Cards**, search for the original order code. Identify the correct wallet by ID and record its remaining balance.
3. Adjust the old wallet's balance to zero.
4. Create a replacement card for the remaining balance using a new secure code. Enter the original order code in **Created for order** and optionally record the old wallet ID in **Note**.
5. Copy the code from the one-time popup and deliver it securely to the customer.

# Helper scripts

You can create wallets with a specified balance for all (or given) customers with the following script that is included:

```ts
import { bootstrap } from '@vendure/core';
import { createWalletsForCustomers } from '@pinelab/vendure-plugin-store-credit';
import dotenv from 'dotenv';
dotenv.config({ path: process.env.ENV_FILE });

// Import vendure config after dotenv.config() so env variables are available in config
import('./vendure-config')
  .then(async ({ config }) => {
    const app = await bootstrap(config);
    const wallets = await createWalletsForCustomers(
      app,
      // Details for all wallets
      {
        name: 'Special promotion wallet',
        balance: 123456,
        balanceDescription: 'Special promotion credits',
      },
      // Administrator email address to use for record-keeping
      'admin@example.com',
      // A list of customer email addresses to create wallets for. If omitted, all customers get a wallet.
      undefined
    );
    console.log(`Created ${wallets.length} wallets`);
    await app.close();
  })
  .catch((err) => {
    console.error(err);
  });
```

# FAQ

## Can I create a wallet with an initial starting balance?

To create a wallet with an initial starting balance, you can create a wallet for a customer on the customer detail page in the admin dashboard. Wallets always start with a balance of 0, but you can adjust the balance to anything you want after creation. Wallets always start with 0, so that you can recalculate the current balance by 'rerunning' all the adjustments.

## Can I delete a customer's wallet?

Currently you can not delete a wallet, because of accountability: you need to be able to see the history of adjustments on the wallet. Future version will allow you to archive a wallet.
