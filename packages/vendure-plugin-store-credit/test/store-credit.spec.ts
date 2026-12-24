import { createHash } from 'node:crypto';
import {
  ChannelService,
  DefaultLogger,
  DefaultStockLocationStrategy,
  EntityHydrator,
  EventBus,
  HistoryService,
  ID,
  idsAreEqual,
  LogLevel,
  mergeConfig,
  Order,
  Payment,
  PaymentMethod,
  Product,
  ProductVariant,
  ProductVariantService,
  RequestContext,
  ShippingMethod,
  StockLocation,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  E2E_DEFAULT_CHANNEL_TOKEN,
  registerInitializer,
  SimpleGraphQLClient,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import { TestServer } from '@vendure/testing/lib/test-server';
import { getSuperadminContext } from '@vendure/testing/lib/utils/get-superadmin-context';
import gql from 'graphql-tag';
import { firstValueFrom } from 'rxjs';
import { filter, take, timeout, toArray } from 'rxjs/operators';
import { beforeAll, describe, expect, it } from 'vitest';
import { LanguageCode } from '../../test/src/generated/admin-graphql';
import { AddPaymentToOrder } from '../../test/src/generated/shop-graphql';
import { initialData } from '../../test/src/initial-data';
import {
  addItem,
  createSettledOrder,
  getActiveOrder,
  proceedToArrangingPayment,
  SettledOrder,
} from '../../test/src/shop-utils';
import { testPaymentMethod } from '../../test/src/test-payment-method';
import {
  MutationAdjustBalanceForWalletArgs,
  MutationCreateWalletArgs,
  MutationRefundPaymentToStoreCreditArgs,
  QueryWalletByCodeArgs,
  Wallet,
  WalletAdjustment,
} from '../src/api/generated/graphql';
import { storeCreditPaymentHandler } from '../src/config/payment-method-handler';
import { Wallet as WalletEntity } from '../src/entities/wallet.entity';
import { GiftCardsCreatedEvent } from '../src/events/gift-cards-created.event';
import { createWalletsForCustomers } from '../src/services/exported-helpers';
import { WalletService } from '../src/services/wallet.service';
import { StoreCreditPlugin } from '../src/store-credit.plugin';
import {
  ADJUST_BALANCE_FOR_WALLET,
  buildRandomAmounts,
  CANCEL_ORDER,
  CREATE_CHANNEL,
  CREATE_PAYMENT_METHOD,
  CREATE_PRODUCT,
  CREATE_PRODUCT_VARIANTS,
  CREATE_WALLET,
  channel2Input,
  channel3Input,
  channel4Input,
  GET_CUSTOMER_WITH_WALLETS,
  GET_WALLET_BY_CODE,
  GET_WALLET_WITH_ADJUSTMENTS,
  MAGIC_NUMBER,
  REFUND_PAYMENT_TO_STORE_CREDIT,
  sum,
  WalletAdjustmentSubscriber,
} from './helpers';

let server: TestServer;
let adminClient: SimpleGraphQLClient;
let shopClient: SimpleGraphQLClient;
let serverStarted = false;
let ctx: RequestContext;
let giftCardForTest: (() => { price: number; cardCode: string }) | undefined;

beforeAll(async () => {
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  const config = mergeConfig(testConfig, {
    logger: new DefaultLogger({ level: LogLevel.Debug }),
    catalogOptions: {
      stockLocationStrategy: new DefaultStockLocationStrategy(),
    },
    plugins: [
      StoreCreditPlugin.init({
        createGiftCardWallet: async (ctx, injector, _order, orderLine) => {
          const entityHydrator = injector.get(EntityHydrator);
          await entityHydrator.hydrate(ctx, orderLine, {
            relations: ['productVariant'],
          });
          if (idsAreEqual(orderLine.productVariant.productId, 2)) {
            return (
              giftCardForTest?.() ?? { price: 100, cardCode: '8pZ2nL9qX5mB' }
            );
          }
          if (
            idsAreEqual(orderLine.productVariant.productId, 3) &&
            idsAreEqual(ctx.channelId, 5)
          ) {
            return { price: 1000000, cardCode: 'K7nR4vT9yLp2' };
          }
          if (
            idsAreEqual(orderLine.productVariant.productId, 3) &&
            idsAreEqual(ctx.channelId, 6)
          ) {
            return { price: 1000000, cardCode: 'qX5mB8pZ2nL9' };
          }
          if (
            idsAreEqual(orderLine.productVariant.productId, 3) &&
            idsAreEqual(ctx.channelId, 7)
          ) {
            return { price: 1000000, cardCode: 'Wj3hG6sA1kM4' };
          }
          return false;
        },
      }),
    ],
    paymentOptions: {
      paymentMethodHandlers: [testPaymentMethod],
    },
    dbConnectionOptions: {
      subscribers: [WalletAdjustmentSubscriber],
    },
  });

  ({ server, adminClient, shopClient } = createTestEnvironment(config));
  await server.init({
    initialData: {
      ...initialData,
      paymentMethods: [
        {
          name: testPaymentMethod.code,
          handler: { code: testPaymentMethod.code, arguments: [] },
        },
      ],
    },
    productsCsvPath: '../test/src/products-import.csv',
    customerCount: 5,
  });
  serverStarted = true;
  await adminClient.asSuperAdmin();

  //create a new Payment Method
  await adminClient.query(CREATE_PAYMENT_METHOD, {
    input: {
      code: 'store-credit',
      enabled: true,
      handler: {
        code: storeCreditPaymentHandler.code,
        arguments: [],
      },
      translations: [
        {
          name: 'Store Credit',
          languageCode: LanguageCode.EnUs,
        },
      ],
    },
  });
  ctx = await getSuperadminContext(server.app);
}, 60000);

describe('Wallets and Adjustments', () => {
  it('Should start successfully', async () => {
    expect(serverStarted).toBe(true);
  });

  it('Should create a wallet for a customer in a specific channel', async () => {
    const { createWallet: wallet } = await adminClient.query<
      { createWallet: Wallet },
      MutationCreateWalletArgs
    >(CREATE_WALLET, {
      input: {
        customerId: 1,
        name: 'My Wallet',
        metadata: { source: 'test', tags: ['e2e'] },
      },
    });
    expect(wallet.id).toBeDefined();
    expect(wallet.name).toBe('My Wallet');
    expect(wallet.currencyCode).toBe('USD');
    expect(wallet.metadata).toEqual({ source: 'test', tags: ['e2e'] });
  });

  it('Should fetch wallets on a Customer object', async () => {
    const { customer } = await adminClient.query(GET_CUSTOMER_WITH_WALLETS, {
      id: '1',
    });
    expect(customer).toBeDefined();
    expect(customer).not.toBeNull();
    expect(customer?.wallets).toBeDefined();
    expect(customer?.wallets.totalItems).toBeGreaterThanOrEqual(1);
    expect(customer?.wallets.items.length).toBeGreaterThanOrEqual(1);
    const wallet = customer?.wallets.items[0];
    expect(wallet.id).toBeDefined();
    expect(wallet.name).toBe('My Wallet');
  });

  it("Should credit a wallet's balance", async () => {
    const { adjustBalanceForWallet: wallet } = await adminClient.query<
      { adjustBalanceForWallet: Wallet },
      MutationAdjustBalanceForWalletArgs
    >(ADJUST_BALANCE_FOR_WALLET, {
      input: {
        walletId: 1,
        amount: 100,
        description: 'Adjusted by superadmin',
      },
    });
    expect(wallet.balance).toBe(100);
    expect(wallet.adjustments.items.length).toBe(1);
    expect(wallet.adjustments.items[0].amount).toBe(100);
    expect(wallet.adjustments.items[0].description).toBe(
      'Adjusted by superadmin',
    );
    expect(wallet.adjustments.items[0].mutatedBy.id).toBe('T_1');
  });

  it("Should debit a wallet's balance", async () => {
    const { adjustBalanceForWallet: wallet } = await adminClient.query<
      { adjustBalanceForWallet: Wallet },
      MutationAdjustBalanceForWalletArgs
    >(ADJUST_BALANCE_FOR_WALLET, {
      input: {
        walletId: 1,
        amount: -70,
        description: 'Adjusted by superadmin',
      },
    });
    expect(wallet.balance).toBe(30);
    expect(wallet.adjustments.items.length).toBe(2);
    expect(wallet.adjustments.items[0].amount).toBe(100);
    expect(wallet.adjustments.items[1].amount).toBe(-70);
  });

  it('Should rollback wallet update when adjustment creation fails', async () => {
    // Check state before failed adjustment
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      {
        id: 1,
      },
    );
    expect(walletBefore.balance).toBe(30);
    expect(walletBefore.adjustments.items.length).toBe(2);
    await expect(
      adminClient.query<
        { adjustBalanceForWallet: Wallet },
        MutationAdjustBalanceForWalletArgs
      >(ADJUST_BALANCE_FOR_WALLET, {
        input: {
          walletId: 1,
          amount: MAGIC_NUMBER,
          description: 'This should fail',
        },
      }),
    ).rejects.toThrow(
      'Update Failed: You passed the forbidden Magic Number 3131746989',
    );
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      {
        id: 1,
      },
    );
    expect(walletAfter.balance).toBe(30);
    expect(walletAfter.adjustments.items.length).toBe(2);
    expect(walletAfter.adjustments.items[0].amount).toBe(100);
    expect(walletAfter.adjustments.items[1].amount).toBe(-70);
  });

  it('Should apply 200+ sequential credits/debits and keep adjustments consistent', async () => {
    const walletId = 1;

    const N = 200;
    const amounts = buildRandomAmounts(N, { maxAbs: 50, seed: 42 });
    const expectedDelta = sum(amounts);

    for (const amount of amounts) {
      await adminClient.query(ADJUST_BALANCE_FOR_WALLET, {
        input: { walletId, amount, description: 'adjusted by superadmin' },
      });
    }

    const { wallet } = await adminClient.query(GET_WALLET_WITH_ADJUSTMENTS, {
      id: walletId,
    });

    const adjustments = [...wallet.adjustments.items].sort(
      (a, b) => +new Date(a.createdAt) - +new Date(b.createdAt),
    );

    expect(adjustments.length).toBeGreaterThanOrEqual(N);

    const lastN = adjustments.slice(-N);
    for (let i = 0; i < N; i++) {
      expect(lastN[i].amount).toBe(amounts[i]);
    }

    const deltaFromAdjustments = sum(lastN.map((a) => a.amount));
    expect(deltaFromAdjustments).toBe(expectedDelta);

    const previousBalance = wallet.balance - deltaFromAdjustments;
    expect(wallet.balance).toBe(previousBalance + expectedDelta);
  }, 30_000);

  it('Should return a paginated list of wallet adjustments when valid limit and offset parameters are provided', async () => {
    const walletId = 1;

    const N = 200;
    const take = 13;
    const skip = 14;

    const { wallet } = await adminClient.query(GET_WALLET_WITH_ADJUSTMENTS, {
      id: walletId,
      options: {
        take,
        skip,
      },
    });
    expect(wallet.adjustments.totalItems).toBeGreaterThanOrEqual(N);
    expect(wallet.adjustments.items.length).toBe(take);
    // First item in this page is the (skip+1)th adjustment overall
    expect(wallet.adjustments.items.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Order with store credit payment', () => {
  beforeAll(async () => {
    await adminClient.query<
      { adjustBalanceForWallet: Wallet },
      MutationAdjustBalanceForWalletArgs
    >(ADJUST_BALANCE_FOR_WALLET, {
      input: {
        walletId: 1,
        amount: 1000000,
        description: 'Adjusted by superadmin',
      },
    });
  });

  it('Prepares an order for payment', async () => {
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await addItem(shopClient, 'T_1', 1);
    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Martinho Pinelabio',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    expect(order.totalWithTax).toBe(155880);
  });

  it.each(['0', '-500', '10.5', '100abc', ''])(
    'Rejects invalid store-credit amount %j without changing the wallet balance',
    async (amount) => {
      const { wallet: before } = await adminClient.query(
        GET_WALLET_WITH_ADJUSTMENTS,
        { id: 1 },
      );
      await expect(
        shopClient.query(AddPaymentToOrder, {
          input: {
            method: 'store-credit',
            metadata: { walletId: 1, amount },
          },
        }),
      ).rejects.toThrow('Payment amount must be a positive integer');
      const { wallet: after } = await adminClient.query(
        GET_WALLET_WITH_ADJUSTMENTS,
        { id: 1 },
      );
      expect(after.balance).toBe(before.balance);
      expect(after.adjustments.totalItems).toBe(before.adjustments.totalItems);
    },
  );

  it('Declines payment with both a wallet ID and a gift card code without debiting the wallet', async () => {
    const { wallet: before } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { walletId: 1, giftCardCode: 'UNRECOGNIZED', amount: 50 },
      },
    });
    expect(addPaymentToOrder.errorCode).toBe('PAYMENT_DECLINED_ERROR');
    const { wallet: after } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    expect(after.balance).toBe(before.balance);
    expect(after.adjustments.totalItems).toBe(before.adjustments.totalItems);
    expect(addPaymentToOrder.paymentErrorMessage).toBe(
      'Provide either a wallet ID or a gift card code, not both',
    );
  });

  it('Should partially pay for order with store-credit using amount input', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { walletId: 1, amount: 100_000 },
      },
    });
    expect(addPaymentToOrder?.errorCode).toBeUndefined();
    const order = addPaymentToOrder;
    expect(order.id).toBeDefined();
    expect(order.state).toBe('ArrangingPayment');
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    expect(walletAfter.balance).toBe(walletBefore.balance - 100_000);
    const lastAdjustment =
      walletAfter.adjustments.items[walletAfter.adjustments.items.length - 1];
    expect(lastAdjustment.description).toBe(`Paid for order ${order.code}`);
    expect(lastAdjustment.amount).toBe(-100_000);
  });

  it('Should pay outstanding amount for order without specifying amount', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    const { addPaymentToOrder: order } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: { walletId: 1 },
        },
      },
    );
    expect(order?.errorCode).toBeUndefined();
    expect(order.id).toBeDefined();
    expect(order.state).toBe('PaymentSettled');
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 1 },
    );
    const leftToPay = order.totalWithTax - 100_000; // already paid in previous test
    expect(walletAfter.balance).toBeLessThan(walletBefore.balance);
    // Expect the new balance to be the old balance minus the amount paid
    expect(walletAfter.balance).toBe(walletBefore.balance - leftToPay);
    const lastAdjustment =
      walletAfter.adjustments.items[walletAfter.adjustments.items.length - 1];
    expect(lastAdjustment.description).toBe(`Paid for order ${order.code}`);
    expect(lastAdjustment.amount).toBe(-leftToPay);
    expect(lastAdjustment.mutatedBy.id).toBe('T_2');
  });

  it('Should fail to pay with insufficient funds', async () => {
    await adminClient.query<{ createWallet: Wallet }, MutationCreateWalletArgs>(
      CREATE_WALLET,
      {
        input: {
          customerId: 1,
          name: 'My Other Wallet',
        },
      },
    );

    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await addItem(shopClient, 'T_1', 1);

    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Martinho Pinelabio',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { walletId: 3 },
      },
    });
    expect(addPaymentToOrder?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
    await adminClient.query(CANCEL_ORDER, { id: 2 });
  });
});

let walletWithEuroCurrency: Wallet;

describe('Channel awareness', () => {
  let walletForChannel2: Wallet;
  let walletForChannel3: Wallet;
  let walletForChannel4: Wallet;

  it('Prepares channels and wallets in channels', async () => {
    // Create channels and assign products etc to them
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel2Input,
        sellerId: 'T_1',
      },
    });
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel3Input,
        sellerId: 'T_1',
      },
    });
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel4Input,
        sellerId: 'T_1',
      },
    });
    await assignEntititesToChannels([2, 3, 4]);

    // create wallets in channels and adjust balance
    walletForChannel2 = await createWalletForChannel(channel2Input.token);
    walletForChannel3 = await createWalletForChannel(channel3Input.token);
    walletForChannel4 = await createWalletForChannel(channel4Input.token);

    // Create active orders for both channels, otherwise an NO_ACTIVE_ORDER_ERROR will be thrown.
    await createActiveOrderForChannel(channel2Input.token);
    await createActiveOrderForChannel(channel3Input.token);
    await createActiveOrderForChannel(channel4Input.token);

    expect(walletForChannel2.balance).toBe(1000000);
    expect(walletForChannel2.currencyCode).toBe('USD');
    expect(walletForChannel3.balance).toBe(1000000);
    expect(walletForChannel3.currencyCode).toBe('USD');
    expect(walletForChannel4.balance).toBe(1000000);
    expect(walletForChannel4.currencyCode).toBe('EUR');
    walletWithEuroCurrency = walletForChannel4;
  });

  it('Fails to pay with wallet from another channel', async () => {
    shopClient.setChannelToken(channel2Input.token);
    const { addPaymentToOrder: err } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: {
            walletId: String(walletForChannel3.id).replace('T_', ''),
          }, // wallet from channel 3, while we are in channel 2
        },
      },
    );
    expect(err?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
    expect(err?.paymentErrorMessage).toBe(
      'Wallet is not available for payment',
    );
  });

  it('Should be allowed to pay with wallet from matching channel', async () => {
    shopClient.setChannelToken(channel2Input.token);
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: {
          walletId: String(walletForChannel2.id).replace('T_', ''),
        }, // wallet from channel 2, while we are in channel 2
      },
    });
    expect(addPaymentToOrder?.errorCode).toBeUndefined();
    adminClient.setChannelToken(channel2Input.token);
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: String(walletForChannel2.id).replace('T_', '') },
    );
    expect(walletAfter.balance).toBeLessThan(1000000);
  });

  it('Fails to pay with a wallet in the correct channel, but in the wrong currency', async () => {
    shopClient.setChannelToken('test-3-token');
    const { addPaymentToOrder: err } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: { walletId: walletForChannel3.id }, // wallet from channel 3, while we are in channel 4
        },
      },
    );
    expect(err?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
  });
});

describe('Refunding Order', () => {
  let orderToRefund: SettledOrder;
  let paymentToRefund: NonNullable<SettledOrder['payments']>[number];
  let refundWallet: Wallet;

  it('Creates a new wallet', async () => {
    adminClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    const { createWallet } = await adminClient.query<
      { createWallet: Wallet },
      MutationCreateWalletArgs
    >(CREATE_WALLET, {
      input: {
        customerId: 1,
        name: 'My new wallet',
      },
    });
    refundWallet = createWallet;
    expect(refundWallet.id).toBeDefined();
    expect(refundWallet.balance).toBe(0);
  });

  it('Places an order with a "real" payment method', async () => {
    shopClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    let activeOrder = await getActiveOrder(shopClient);
    while (activeOrder) {
      await adminClient.query(CANCEL_ORDER, {
        id: activeOrder?.id?.replace('T_', ''),
      });
      activeOrder = await getActiveOrder(shopClient);
    }
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await createSettledOrder(shopClient, 1);
    orderToRefund = order;
    const payment = order.payments?.[0];
    if (!payment) throw new Error('Order payment not found');
    paymentToRefund = payment;
    expect(order.id).toBeDefined();
    expect(order.state).toBe('PaymentSettled');
    expect(order.payments?.length).toBe(1);
    expect(order.payments?.[0].method).toBe(testPaymentMethod.code);
    expect(order.payments?.[0].amount).toBe(492140);
    expect(order.totalWithTax).toBe(492140);
  });

  it('Fails to refund when wallet currency does not match order currency', async () => {
    await expect(
      adminClient.query<
        { refundPaymentToStoreCredit: WalletAdjustment },
        MutationRefundPaymentToStoreCreditArgs
      >(REFUND_PAYMENT_TO_STORE_CREDIT, {
        input: {
          paymentId: paymentToRefund.id,
          amount: 1234,
          reason: 'Product Damaged',
          walletId: walletWithEuroCurrency.id,
        },
      }),
    ).rejects.toThrow(
      "Wallet currency 'EUR' does not match order currency 'USD'. Can not refund payment to this wallet.",
    );
  });

  it('Fails to refund when refunding more than the payment amount', async () => {
    await expect(
      adminClient.query<
        { refundPaymentToStoreCredit: WalletAdjustment },
        MutationRefundPaymentToStoreCreditArgs
      >(REFUND_PAYMENT_TO_STORE_CREDIT, {
        input: {
          paymentId: paymentToRefund.id,
          amount: paymentToRefund.amount + 99, // More than the payment, should fail
          reason: 'Product Damaged',
          walletId: refundWallet.id,
        },
      }),
    ).rejects.toThrow(
      'Refund amount 492239 is greater than payment amount 492140',
    );
  });

  it('Should refund payment to store credit', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: refundWallet.id },
    );
    expect(walletBefore.balance).toBe(0);
    const { refundPaymentToStoreCredit: adjustment } = await adminClient.query<
      { refundPaymentToStoreCredit: WalletAdjustment },
      MutationRefundPaymentToStoreCreditArgs
    >(REFUND_PAYMENT_TO_STORE_CREDIT, {
      input: {
        paymentId: paymentToRefund.id,
        amount: 492140,
        reason: 'Product Damaged',
        walletId: refundWallet.id,
      },
    });
    expect(adjustment.id).toBeDefined();
    expect(adjustment.amount).toBe(492140);
    expect(adjustment.description).toBe(
      `Refund for order ${orderToRefund.code}: Product Damaged`,
    );
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: refundWallet.id },
    );
    expect(walletAfter.balance).toBe(492140);
    expect(walletAfter.adjustments.items.length).toBe(1);
    expect(walletAfter.adjustments.items[0].amount).toBe(492140);
    expect(walletAfter.adjustments.items[0].description).toContain(
      `Refund for order ${orderToRefund.code}: Product Damaged`,
    );
  });

  it('Created a refund and history entry on the order', async () => {
    const { order } = await adminClient.query(
      gql`
        query GetOrderDetail($id: ID!) {
          order(id: $id) {
            id
            payments {
              id
              refunds {
                id
                total
                reason
                method
                state
                metadata
                adjustment
                shipping
                items
                transactionId
              }
            }
            history {
              items {
                type
                data
              }
            }
          }
        }
      `,
      { id: orderToRefund.id },
    );
    const payment = order.payments.find((p) => p.id === paymentToRefund.id);
    const refund = payment?.refunds?.[0];
    expect(refund).toBeDefined();
    expect(refund).toMatchObject({
      total: 492140,
      reason: 'Product Damaged',
      method: 'test-payment-method',
      state: 'Settled',
      metadata: {
        walletId: expect.any(String),
        walletAdjustmentId: expect.any(String),
      },
      transactionId: "Refunded to wallet 'My new wallet' (6)",
    });
    expect(order.history.items[order.history.items.length - 1].data.note).toBe(
      `Refunded 492140 for order ${orderToRefund.code}: Product Damaged`,
    );
  });

  it('Can not refund again via built-in refund mutation', async () => {
    const result = await adminClient.query(
      gql`
        mutation RefundOrder($input: RefundOrderInput!) {
          refundOrder(input: $input) {
            ... on Refund {
              id
              state
              items
              shipping
              adjustment
              transactionId
              paymentId
              __typename
            }
            ... on ErrorResult {
              errorCode
              message
              __typename
            }
            __typename
          }
        }
      `,
      {
        input: {
          reason: 'Test',
          paymentId: paymentToRefund.id,
          amount: 55555,
          shipping: 0,
          adjustment: 0,
        },
      },
    );
    expect(result.refundOrder).toMatchObject({
      errorCode: 'REFUND_AMOUNT_ERROR',
      message:
        'The amount specified exceeds the refundable amount for this payment',
    });
  });
});

describe('Exported helpers', () => {
  it('Should create wallets for customers', async () => {
    const wallets = await createWalletsForCustomers(
      server.app,
      {
        name: 'Special promotion wallet',
        balance: 123456,
        balanceDescription: 'Special promotion credits',
      },
      'superadmin',
      undefined,
      2,
    );
    expect(wallets.length).toBe(5);
    wallets.forEach((wallet) => {
      expect(wallet.name).toBe('Special promotion wallet');
      expect(wallet.balance).toBe(123456);
      expect(wallet.currencyCode).toBe('USD');
    });
  });
});

describe('Gift Card Wallet CRUD', () => {
  it('Should create a gift card wallet in a specific channel', async () => {
    const { createWallet: wallet } = await adminClient.query<
      { createWallet: Wallet },
      MutationCreateWalletArgs
    >(CREATE_WALLET, {
      input: {
        name: 'Gift card 7K9P2W1Z8N',
        code: '7K9P2W1Z8N',
      },
    });
    expect(wallet.id).toBeDefined();
    expect(wallet.name).toBe('Gift card');
    expect(wallet.code).toBe('7K9P2W1Z8N');
    expect(wallet.currencyCode).toBe('USD');

    const stored = await server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity)
      .findOneByOrFail({ id: String(wallet.id).replace('T_', '') });
    expect(stored.legacyCode).toBeNull();
    expect(stored.hashedCode).toBe(
      '1183e345e3efaa9171e60ee860ccd4b93996d3a5ab95a9c433c029f651e74938',
    );
    expect(JSON.stringify(stored)).not.toContain(wallet.code);

    const { wallet: fetched } = await adminClient.query(GET_GIFT_CARD_DETAILS, {
      id: wallet.id,
    });
    expect(fetched.code).toBeNull();
  });

  it('Should find a new gift card by code without returning its plaintext', async () => {
    // Use adminClient: walletByCode on the admin API requires UpdateOrder permission,
    // which superadmin has. Using adminClient avoids polluting the shopClient's
    // active order state which is relied on by later test blocks.
    const { walletByCode: wallet } = await adminClient.query<
      { walletByCode: Wallet },
      QueryWalletByCodeArgs
    >(GET_WALLET_BY_CODE, {
      code: '7K9P2W1Z8N',
    });
    expect(wallet.id).toBeDefined();
    expect(wallet.name).toBe('Gift card');
    expect(wallet.code).toBeNull();
    expect(wallet.currencyCode).toBe('USD');
  });

  it('should return null when provided with a non-existent gift card code', async () => {
    const { walletByCode } = await adminClient.query<
      { walletByCode: Wallet | null },
      QueryWalletByCodeArgs
    >(GET_WALLET_BY_CODE, {
      code: 'non-existent-code',
    });
    expect(walletByCode).toBeNull();
  });
});

describe('Gift Card Payment', () => {
  beforeAll(async () => {
    await adminClient.query<
      { adjustBalanceForWallet: Wallet },
      MutationAdjustBalanceForWalletArgs
    >(ADJUST_BALANCE_FOR_WALLET, {
      input: {
        walletId: 12,
        amount: 1_000_000,
        description: 'Adjusted by superadmin',
      },
    });
  });

  it('Prepares an order for payment', async () => {
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await addItem(shopClient, 'T_1', 1);
    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Martinho Pinelabio',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    expect(order.totalWithTax).toBe(155880);
  });

  it('Should partially pay for order with gift card', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 12 },
    );
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { giftCardCode: '7K9P2W1Z8N', amount: 100_000 },
      },
    });
    expect(addPaymentToOrder.errorCode).toBeUndefined();
    const order = addPaymentToOrder;
    expect(order.id).toBeDefined();
    expect(order.state).toBe('ArrangingPayment');
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 12 },
    );
    expect(walletAfter.balance).toBe(walletBefore.balance - 100_000);
    const lastAdjustment =
      walletAfter.adjustments.items[walletAfter.adjustments.items.length - 1];
    expect(lastAdjustment.description).toBe(`Paid for order ${order.code}`);
    expect(lastAdjustment.amount).toBe(-100_000);
  });

  it('Should pay outstanding amount for order using a gift card wallet without specifying amount', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 12 },
    );
    const { addPaymentToOrder: order } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: { giftCardCode: '7K9P2W1Z8N' },
        },
      },
    );
    expect((order as any)?.errorCode).toBeUndefined();
    expect(order.id).toBeDefined();
    expect(order.state).toBe('PaymentSettled');
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: 12 },
    );
    const leftToPay = order.totalWithTax - 100_000; // already paid in previous test
    expect(walletAfter.balance).toBeLessThan(walletBefore.balance);
    // Expect the new balance to be the old balance minus the amount paid
    expect(walletAfter.balance).toBe(walletBefore.balance - leftToPay);
    const lastAdjustment =
      walletAfter.adjustments.items[walletAfter.adjustments.items.length - 1];
    expect(lastAdjustment.description).toBe(`Paid for order ${order.code}`);
    expect(lastAdjustment.amount).toBe(-leftToPay);
    expect(lastAdjustment.mutatedBy.id).toBe('T_2');
  });

  it('Declines unknown codes and stored hashes without persisting or returning them', async () => {
    await createActiveOrderForChannel(E2E_DEFAULT_CHANNEL_TOKEN);
    const order = await getActiveOrder(shopClient);
    if (!order) throw new Error('Expected an active order');
    const walletRepo = server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity);
    const stored = await walletRepo.findOneByOrFail({ id: 12 });
    for (const code of ['NON_EXISTENT_CODE', stored.hashedCode]) {
      const { addPaymentToOrder } = await shopClient.query(
        ADD_GIFT_CARD_PAYMENT,
        {
          metadata: { giftCardCode: code },
        },
      );
      expect(addPaymentToOrder).toMatchObject({
        errorCode: 'PAYMENT_DECLINED_ERROR',
        paymentErrorMessage: 'No wallet found for gift card code',
      });
      expect(JSON.stringify(addPaymentToOrder)).not.toContain(code);
    }
    const payments = await getPersistedPayments(order.id);
    expect(payments).toHaveLength(2);
    for (const payment of payments) {
      expect(payment.state).toBe('Declined');
      expect(payment.metadata).toEqual({});
      expect(payment.errorMessage).toBe('No wallet found for gift card code');
    }
    const updated = await walletRepo.findOneByOrFail({ id: stored.id });
    expect(updated.balance).toBe(stored.balance);
    await adminClient.query(CANCEL_ORDER, { id: order.id });
  });

  it('Should fail to pay with a gift card having insufficient funds', async () => {
    const { createWallet: wallet } = await adminClient.query<
      { createWallet: Wallet },
      MutationCreateWalletArgs
    >(CREATE_WALLET, {
      input: {
        name: 'Gift card with no funds',
        code: 'NO_FUNDS_GIFT_CARD',
      },
    });

    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await addItem(shopClient, 'T_1', 1);

    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Martinho Pinelabio',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { giftCardCode: wallet.code },
      },
    });
    expect((addPaymentToOrder as any)?.errorCode).toBe(
      'PAYMENT_DECLINED_ERROR',
    );
    await adminClient.query(CANCEL_ORDER, { id: 9 });
  });
});

describe('Auto-creation on OrderPlacedEvent', () => {
  it('Should create a gift card Product', async () => {
    const { createProduct: product } = await adminClient.query(CREATE_PRODUCT, {
      input: {
        enabled: true,
        translations: [
          {
            languageCode: LanguageCode.En,
            name: 'Gift Code Product',
            slug: 'cyber-kit',
            description: 'Next-gen upgrades.',
          },
        ],
      },
    });

    expect(product.id).toBeDefined();

    const { createProductVariants } = await adminClient.query(
      CREATE_PRODUCT_VARIANTS,
      {
        input: [
          {
            productId: product.id,
            sku: 'CYB-01',
            price: 15000, // $150.00
            translations: [
              { languageCode: LanguageCode.En, name: 'Standard Edition' },
            ],
            stockOnHand: 100,
          },
        ],
      },
    );

    expect(createProductVariants.length).toBe(1);
    expect(createProductVariants[0].id).toBeDefined();
  });

  it('Should create a Wallet and Order History when checking out with gift card Product', async () => {
    const eventBus = server.app.get(EventBus);

    const eventsPromise = firstValueFrom(
      eventBus.ofType(GiftCardsCreatedEvent).pipe(take(1), toArray()),
    );
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await createSettledOrder(shopClient, 1, true, [
      {
        id: 'T_5',
        quantity: 3,
      },
    ]);

    const events = await eventsPromise;

    expect(events).toHaveLength(1);

    expect(events[0].wallets[0].code).toBe('8pZ2nL9qX5mB');
    expect(events[0].wallets[1].code).toMatch(/^8pZ2nL9qX5mB-[A-Z0-9]{4}$/);
    expect(events[0].wallets[2].code).toMatch(/^8pZ2nL9qX5mB-[A-Z0-9]{4}$/);
    expect(events[0].wallets[1].code).not.toBe(events[0].wallets[2].code);

    const [{ order, wallets }] = events;
    const history = await server.app
      .get(HistoryService)
      .getHistoryForOrder(ctx, order.id, false, {});
    const repo = server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity);
    for (const wallet of wallets) {
      const stored = await repo.findOneByOrFail({ id: wallet.id });
      expect(stored).toMatchObject({
        legacyCode: null,
        hashedCode: createHash('sha256')
          .update(wallet.code ?? '')
          .digest('hex'),
        createdForOrder: order.code,
        balance: 100,
      });
      expect(JSON.stringify(stored)).not.toContain(wallet.code);
      expect(JSON.stringify(history.items)).not.toContain(wallet.code);
      expect(history.items.map((item) => item.data.note)).toContain(
        `Gift card wallet #${wallet.id} created with balance 1 for product with id 2`,
      );
    }
  });

  it('Should not create a Wallet for a non Gift Card Product', async () => {
    const eventBus = server.app.get(EventBus);
    const capturedEvents: GiftCardsCreatedEvent[] = [];

    const sub = eventBus
      .ofType(GiftCardsCreatedEvent)
      .subscribe((event) => capturedEvents.push(event));

    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await createSettledOrder(shopClient, 1, true, [
      {
        id: 'T_4',
        quantity: 3,
      },
    ]);

    await new Promise((resolve) => setTimeout(resolve, 50));

    sub.unsubscribe();
    expect(capturedEvents.length).toBe(0);
  });

  it('Does not save gift card codes on new order lines', async () => {
    const eventBus = server.app.get(EventBus);
    const eventsPromise = firstValueFrom(
      eventBus.ofType(GiftCardsCreatedEvent).pipe(take(1), toArray()),
    );

    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await createSettledOrder(shopClient, 1, true, [
      {
        id: 'T_5',
        quantity: 2,
      },
    ]);

    const [{ order, wallets }] = await eventsPromise;
    const stored = await server.app
      .get(TransactionalConnection)
      .getRepository(ctx, Order)
      .findOneOrFail({ where: { id: order.id }, relations: ['lines'] });
    expect(stored.lines).toHaveLength(1);
    expect(stored.lines[0].customFields.giftCardCodes ?? []).toEqual([]);
    for (const wallet of wallets) {
      expect(JSON.stringify(stored.lines)).not.toContain(wallet.code);
    }
  });

  it('Requires a gift card code to redeem an auto-created gift card at guest checkout', async () => {
    shopClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    adminClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    const eventBus = server.app.get(EventBus);
    const eventsPromise = firstValueFrom(
      eventBus.ofType(GiftCardsCreatedEvent).pipe(
        filter((event) => event.wallets.length > 0),
        take(1),
        toArray(),
      ),
    );

    // Customer 1 purchases a gift card product
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    await createSettledOrder(shopClient, 1, true, [
      {
        id: 'T_5',
        quantity: 1,
      },
    ]);

    const events = await eventsPromise;
    expect(events).toHaveLength(1);
    const giftCardWallet = events[0].wallets[0];
    expect(giftCardWallet.code).toMatch(/^8pZ2nL9qX5mB/);
    expect(giftCardWallet.balance).toBe(100);

    await shopClient.asAnonymousUser();
    const order = await addItem(shopClient, 'T_1', 1);
    const { setCustomerForOrder } = await shopClient.query(
      SET_GIFT_CARD_ORDER_CUSTOMER,
      {
        input: {
          emailAddress: 'giftcard-receiver@example.com',
          firstName: 'Gift',
          lastName: 'Receiver',
        },
      },
    );
    expect(setCustomerForOrder?.errorCode).toBeUndefined();

    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Gift Receiver',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    expect(order.totalWithTax).toBe(155880);

    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: giftCardWallet.id },
    );

    const { addPaymentToOrder: declined } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: { walletId: giftCardWallet.id, amount: 50 },
        },
      },
    );
    expect(declined.errorCode).toBe('PAYMENT_DECLINED_ERROR');
    const { wallet: walletAfterDecline } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: giftCardWallet.id },
    );
    expect(walletAfterDecline.balance).toBe(walletBefore.balance);
    expect(walletAfterDecline.adjustments.totalItems).toBe(
      walletBefore.adjustments.totalItems,
    );

    const { walletByCode } = await shopClient.query(GET_WALLET_BY_CODE, {
      code: giftCardWallet.code,
    });
    expect(walletByCode.id).toBe(walletBefore.id);
    expect(walletByCode.code).toBeNull();

    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: { giftCardCode: giftCardWallet.code, amount: 50 },
      },
    });
    expect(addPaymentToOrder?.errorCode).toBeUndefined();
    const paidOrder = addPaymentToOrder;
    expect(paidOrder.id).toBeDefined();
    expect(paidOrder.state).toBe('ArrangingPayment');

    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: giftCardWallet.id },
    );
    expect(walletAfter.balance).toBe(walletBefore.balance - 50);
    const payments = await getPersistedPayments(paidOrder.id);
    const settled = payments.find((payment) => payment.state === 'Settled');
    expect(settled?.metadata).toEqual({ walletId: giftCardWallet.id });
    expect(JSON.stringify(payments)).not.toContain(giftCardWallet.code);
  });

  it("Should fail to pay with another Customer's wallet", async () => {
    const { createWallet: wallet } = await adminClient.query<
      { createWallet: Wallet },
      MutationCreateWalletArgs
    >(CREATE_WALLET, {
      input: {
        customerId: 2,
        name: 'My Wallet',
        metadata: { source: 'test', tags: ['e2e'] },
      },
    });

    await adminClient.query<
      { adjustBalanceForWallet: Wallet },
      MutationAdjustBalanceForWalletArgs
    >(ADJUST_BALANCE_FOR_WALLET, {
      input: {
        walletId: wallet.id,
        amount: 1000000,
        description: 'Adjusted by superadmin',
      },
    });

    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await addItem(shopClient, 'T_1', 1);
    const transitionRes = await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Martinho Pinelabio',
        streetLine1: 'Verzetsstraat',
        streetLine2: '12a',
        city: 'Liwwa',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect((transitionRes as any)?.errorCode).toBeUndefined();
    expect(order.totalWithTax).toBe(155880);

    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: {
          walletId: String(wallet.id).replace('T_', ''),
          amount: 100_000,
        },
      },
    });

    expect(addPaymentToOrder?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
    await adminClient.query(CANCEL_ORDER, {
      id: order?.id,
    });
  });
});

describe('Refunding Order using gift card wallet', () => {
  let orderToRefund: SettledOrder;
  let paymentToRefund: NonNullable<SettledOrder['payments']>[number];
  let refundWallet: Wallet;

  it('Creates a new gift card wallet', async () => {
    const eventBus = server.app.get(EventBus);

    const eventsPromise = firstValueFrom(
      eventBus.ofType(GiftCardsCreatedEvent).pipe(
        filter((event) => event.wallets.length > 0),
        take(1),
        toArray(),
      ),
    );
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );

    await createSettledOrder(shopClient, 1, true, [
      {
        id: 'T_5',
        quantity: 1,
      },
    ]);

    const events = await eventsPromise;

    expect(events).toHaveLength(1);

    expect(events[0].wallets[0].code).toMatch(/^8pZ2nL9qX5mB-[A-Z0-9]{4}$/);
    refundWallet = events[0].wallets[0] as any;
  });

  it('Places an order with a "real" payment method', async () => {
    shopClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    let activeOrder = await getActiveOrder(shopClient);
    while (activeOrder) {
      await adminClient.query(CANCEL_ORDER, {
        id: activeOrder?.id?.replace('T_', ''),
      });
      activeOrder = await getActiveOrder(shopClient);
    }
    await shopClient.asUserWithCredentials(
      'hayden.zieme12@hotmail.com',
      'test',
    );
    const order = await createSettledOrder(shopClient, 1);
    orderToRefund = order;
    const payment = order.payments?.[0];
    if (!payment) throw new Error('Order payment not found');
    paymentToRefund = payment;
    expect(order.id).toBeDefined();
    expect(order.state).toBe('PaymentSettled');
    expect(order.payments?.length).toBe(1);
    expect(order.payments?.[0].method).toBe(testPaymentMethod.code);
    expect(order.payments?.[0].amount).toBe(492140);
    expect(order.totalWithTax).toBe(492140);
  });

  it('Fails to refund when wallet currency does not match order currency', async () => {
    await expect(
      adminClient.query<
        { refundPaymentToStoreCredit: WalletAdjustment },
        MutationRefundPaymentToStoreCreditArgs
      >(REFUND_PAYMENT_TO_STORE_CREDIT, {
        input: {
          paymentId: paymentToRefund.id,
          amount: 1234,
          reason: 'Product Damaged',
          walletId: walletWithEuroCurrency.id,
        },
      }),
    ).rejects.toThrow(
      "Wallet currency 'EUR' does not match order currency 'USD'. Can not refund payment to this wallet.",
    );
  });

  it('Fails to refund when refunding more than the payment amount', async () => {
    await expect(
      adminClient.query<
        { refundPaymentToStoreCredit: WalletAdjustment },
        MutationRefundPaymentToStoreCreditArgs
      >(REFUND_PAYMENT_TO_STORE_CREDIT, {
        input: {
          paymentId: paymentToRefund.id,
          amount: paymentToRefund.amount + 99, // More than the payment, should fail
          reason: 'Product Damaged',
          walletId: refundWallet.id,
        },
      }),
    ).rejects.toThrow(
      'Refund amount 492239 is greater than payment amount 492140',
    );
  });

  it('Should refund payment to gift card wallet', async () => {
    const { wallet: walletBefore } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: refundWallet.id },
    );
    expect(walletBefore.balance).toBe(100);
    const { refundPaymentToStoreCredit: adjustment } = await adminClient.query<
      { refundPaymentToStoreCredit: WalletAdjustment },
      MutationRefundPaymentToStoreCreditArgs
    >(REFUND_PAYMENT_TO_STORE_CREDIT, {
      input: {
        paymentId: paymentToRefund.id,
        amount: 492140,
        reason: 'Product Damaged',
        walletId: refundWallet.id,
      },
    });
    expect(adjustment.id).toBeDefined();
    expect(adjustment.amount).toBe(492140);
    expect(adjustment.description).toBe(
      `Refund for order ${orderToRefund.code}: Product Damaged`,
    );
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: refundWallet.id },
    );
    expect(walletAfter.balance).toBe(492140 + walletBefore.balance);
    expect(walletAfter.adjustments.items.length).toBe(2);
    expect(walletAfter.adjustments.items[1].amount).toBe(492140);
    expect(walletAfter.adjustments.items[1].description).toContain(
      `Refund for order ${orderToRefund.code}: Product Damaged`,
    );
  });

  it('Created a refund and history entry on the order', async () => {
    const { order } = await adminClient.query(
      gql`
        query GetOrderDetail($id: ID!) {
          order(id: $id) {
            id
            payments {
              id
              refunds {
                total
                reason
                method
                state
                metadata
                shipping
                transactionId
              }
            }
            history {
              items {
                type
                data
              }
            }
          }
        }
      `,
      { id: orderToRefund.id },
    );
    const payment = order.payments.find((p) => p.id === paymentToRefund.id);
    const refund = payment?.refunds?.[0];
    expect(refund).toBeDefined();
    expect(refund).toMatchObject({
      total: 492140,
      reason: 'Product Damaged',
      method: 'test-payment-method',
      state: 'Settled',
      metadata: {
        walletId: expect.any(String),
        walletAdjustmentId: expect.any(String),
      },
      transactionId: `Refunded to wallet '${refundWallet.name}' (${refundWallet.id})`,
    });
    expect(order.history.items[order.history.items.length - 1].data.note).toBe(
      `Refunded 492140 for order ${orderToRefund.code}: Product Damaged`,
    );
  });

  it('Can not refund again via built-in refund mutation', async () => {
    const result = await adminClient.query(
      gql`
        mutation RefundOrder($input: RefundOrderInput!) {
          refundOrder(input: $input) {
            ... on Refund {
              id
              state
              items
              shipping
              adjustment
              transactionId
              paymentId
              __typename
            }
            ... on ErrorResult {
              errorCode
              message
              __typename
            }
            __typename
          }
        }
      `,
      {
        input: {
          reason: 'Test',
          paymentId: paymentToRefund.id,
          amount: 55555,
          shipping: 0,
          adjustment: 0,
        },
      },
    );
    expect(result.refundOrder).toMatchObject({
      errorCode: 'REFUND_AMOUNT_ERROR',
      message:
        'The amount specified exceeds the refundable amount for this payment',
    });
  });
});

describe('Gift Card Wallet Channel awareness', () => {
  let walletForChannel5: Wallet;
  let walletForChannel6: Wallet;
  let walletForChannel7: Wallet;

  it('Should create a digital Gift Card Product', async () => {
    const { createProduct: product } = await adminClient.query(CREATE_PRODUCT, {
      input: {
        enabled: true,
        translations: [
          {
            languageCode: LanguageCode.En,
            name: 'Digital Anniversary Gift Card',
            slug: 'anniversary-gift-card',
            description: 'A digital-only credit for the store.',
          },
        ],
      },
    });

    expect(product.id).toBeDefined();

    const { createProductVariants } = await adminClient.query(
      CREATE_PRODUCT_VARIANTS,
      {
        input: [
          {
            productId: product.id,
            sku: 'GIFT-CARD-100',
            price: 10000,
            translations: [
              { languageCode: LanguageCode.En, name: 'Digital Delivery' },
            ],
            // In a real Vendure setup, you might link an Asset (image) here
            assetIds: [],
            stockOnHand: 100,
          },
        ],
      },
    );

    expect(createProductVariants.length).toBe(1);
    const variant = createProductVariants[0];

    expect(variant.id).toBeDefined();
  });

  it('Prepares channels and wallets', async () => {
    // Create channels and assign products etc to them
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel2Input,
        token: 'channel-5-for-gift-code',
        code: 'channel-5-for-gift-code',
        sellerId: 'T_1',
      },
    });
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel3Input,
        token: 'channel-6-for-gift-code',
        code: 'channel-6-for-gift-code',
        sellerId: 'T_1',
      },
    });
    await adminClient.query(CREATE_CHANNEL, {
      input: {
        ...channel4Input,
        token: 'channel-7-for-gift-code',
        code: 'channel-7-for-gift-code',
        sellerId: 'T_1',
      },
    });
    await assignNewEntititesToChannels([5, 6, 7]);

    // create wallets in channels and adjust balance
    walletForChannel5 = await createGiftCardWalletForChannel(
      'channel-5-for-gift-code',
    );
    walletForChannel6 = await createGiftCardWalletForChannel(
      'channel-6-for-gift-code',
    );
    walletForChannel7 = await createGiftCardWalletForChannel(
      'channel-7-for-gift-code',
    );

    // Create active orders for both channels, otherwise an NO_ACTIVE_ORDER_ERROR will be thrown.
    await createActiveOrderForChannel('channel-5-for-gift-code', 'T_6');
    await createActiveOrderForChannel('channel-6-for-gift-code', 'T_6');
    await createActiveOrderForChannel('channel-7-for-gift-code', 'T_6');

    expect(walletForChannel5.balance).toBe(1000000);
    expect(walletForChannel5.currencyCode).toBe('USD');
    expect(walletForChannel6.balance).toBe(1000000);
    expect(walletForChannel6.currencyCode).toBe('USD');
    expect(walletForChannel7.balance).toBe(1000000);
    expect(walletForChannel7.currencyCode).toBe('EUR');
    walletWithEuroCurrency = walletForChannel7;
  });

  it('Fails to pay with wallet from another channel', async () => {
    shopClient.setChannelToken('channel-5-for-gift-code');
    const { addPaymentToOrder: err } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: {
            giftCardCode: walletForChannel6.code,
          },
        },
      },
    );
    expect(err?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
  });

  it('Should be allowed to pay with wallet from matching channel', async () => {
    shopClient.setChannelToken('channel-5-for-gift-code');
    const { addPaymentToOrder } = await shopClient.query(AddPaymentToOrder, {
      input: {
        method: 'store-credit',
        metadata: {
          giftCardCode: walletForChannel5.code,
        },
      },
    });
    expect(addPaymentToOrder?.errorCode).toBeUndefined();
    adminClient.setChannelToken('channel-5-for-gift-code');
    const { wallet: walletAfter } = await adminClient.query(
      GET_WALLET_WITH_ADJUSTMENTS,
      { id: String(walletForChannel5.id).replace('T_', '') },
    );
    expect(walletAfter.balance).toBeLessThan(1000000);
  });

  it('Fails to pay with a wallet in the correct channel, but in the wrong currency', async () => {
    shopClient.setChannelToken('channel-7-for-gift-code');
    const { addPaymentToOrder: err } = await shopClient.query(
      AddPaymentToOrder,
      {
        input: {
          method: 'store-credit',
          metadata: { walletId: walletForChannel6.id }, // wallet from channel 6, while we are in channel 7
        },
      },
    );
    expect(err?.errorCode).toBe('PAYMENT_DECLINED_ERROR');
  });
});

it('Does not expose wallet lookup by ID on the Shop API', async () => {
  await expect(
    shopClient.query(GET_SHOP_WALLET_BY_ID, { id: 1 }),
  ).rejects.toThrow('Cannot query field "wallet" on type "Query"');
});

describe('Gift card storage compatibility', () => {
  beforeAll(() => {
    adminClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
    shopClient.setChannelToken(E2E_DEFAULT_CHANNEL_TOKEN);
  });

  it('Redeems and refunds a legacy gift card without rewriting the code or storing it in payment data', async () => {
    const code = 'legacy-Mh7f824z5P';
    const repo = server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity);
    const legacy = await repo.save(
      repo.create({
        name: 'Previously issued card',
        legacyCode: code,
        balance: 200_000,
        currencyCode: 'USD',
        channels: [ctx.channel],
      }),
    );
    const { walletByCode } = await adminClient.query(GET_WALLET_BY_CODE, {
      code,
    });
    expect(walletByCode.code).toBe(code);

    await createGuestGiftCardOrder('legacy-gift-card@example.com', 'T_1');
    await proceedToArrangingPayment(shopClient, 1, {
      input: {
        fullName: 'Gift Recipient',
        streetLine1: 'Test Street',
        city: 'Leeuwarden',
        postalCode: '8923CP',
        countryCode: 'NL',
      },
    });
    expect(await getActiveOrder(shopClient)).toMatchObject({
      state: 'ArrangingPayment',
    });
    const { addPaymentToOrder } = await shopClient.query(
      ADD_GIFT_CARD_PAYMENT,
      {
        metadata: { giftCardCode: code },
      },
    );
    expect(addPaymentToOrder.state).toBe('PaymentSettled');
    const [payment] = await getPersistedPayments(addPaymentToOrder.id);
    expect(payment.metadata).toEqual({ walletId: legacy.id });
    const charged = await repo.findOneByOrFail({ id: legacy.id });
    expect(charged.balance).toBe(200_000 - payment.amount);
    expect(charged.legacyCode).toBe(code);
    expect(charged.hashedCode).toBeNull();

    const { refundOrder } = await adminClient.query(REFUND_GIFT_CARD_PAYMENT, {
      input: {
        paymentId: addPaymentToOrder.payments[0].id,
        amount: 500,
        shipping: 0,
        adjustment: 0,
      },
    });
    expect(refundOrder).toMatchObject({ state: 'Settled', total: 500 });
    const refunded = await repo.findOneByOrFail({ id: legacy.id });
    expect(refunded.balance).toBe(charged.balance + 500);
  });

  it('Rejects duplicate codes in both storage formats without echoing the code', async () => {
    const legacyCode = 'legacy-X4Kcd86q';
    const newCode = 'new-V88PvxU2';
    const repo = server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity);
    await repo.save(
      repo.create({
        name: 'Legacy duplicate fixture',
        legacyCode,
        balance: 0,
        currencyCode: 'USD',
        channels: [ctx.channel],
      }),
    );
    await adminClient.query(CREATE_WALLET, {
      input: { name: 'New card', code: newCode },
    });

    const walletService = server.app.get(WalletService);
    for (const code of [legacyCode, newCode]) {
      await expect(
        adminClient.query(CREATE_WALLET, { input: { name: code, code } }),
      ).rejects.toHaveProperty('message', 'Gift card code already exists');
      expect(await walletService.getUniqueCode(ctx, code)).toMatch(
        new RegExp(`^${code}-[A-Z0-9]{4}$`),
      );
    }
  });

  it('Rejects an order reference or note containing the issued code without echoing it', async () => {
    const code = 'manual-code-3Vb89fY';
    for (const field of ['createdForOrder', 'note']) {
      await expect(
        adminClient.query(CREATE_WALLET, {
          input: { name: 'Manual gift', code, [field]: `Copied ${code}` },
        }),
      ).rejects.toHaveProperty(
        'message',
        'The order reference and note must not contain the gift card code',
      );
    }
    const { walletByCode } = await adminClient.query(GET_WALLET_BY_CODE, {
      code,
    });
    expect(walletByCode).toBeNull();
  });

  it('Finds legacy cards by their saved name without displaying that name if it contains the code', async () => {
    const code = 'legacy-label-eC3p7Se';
    const name = `Legacy gift ${code}`;
    const repo = server.app
      .get(TransactionalConnection)
      .getRepository(ctx, WalletEntity);
    await repo.save(
      repo.create({
        name,
        legacyCode: code,
        balance: 100,
        currencyCode: 'USD',
        channels: [ctx.channel],
      }),
    );

    const { giftCardWallets } = await adminClient.query(SEARCH_GIFT_CARDS, {
      term: name,
    });
    expect(giftCardWallets.items).toMatchObject([{ name: 'Gift card' }]);
  });

  it('Finds original and replacement cards by order reference and shows the internal note', async () => {
    await createGuestGiftCardOrder('original-gift-card@example.com', 'T_5');
    const event = firstValueFrom(
      server.app.get(EventBus).ofType(GiftCardsCreatedEvent),
    );
    await createSettledOrder(shopClient, 1, false, []);
    const {
      order,
      wallets: [original],
    } = await event;
    const { walletByCode } = await adminClient.query(GET_WALLET_BY_CODE, {
      code: original.code,
    });
    const { createWallet: replacement } = await adminClient.query(
      CREATE_WALLET,
      {
        input: {
          name: 'Replacement',
          code: 'replacement-94y3zDa',
          createdForOrder: order.code,
          note: `Replaces wallet #${walletByCode.id}`,
        },
      },
    );
    const { giftCardWallets } = await adminClient.query(SEARCH_GIFT_CARDS, {
      term: order.code,
    });
    expect(giftCardWallets.totalItems).toBe(2);
    expect(giftCardWallets.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: walletByCode.id,
          name: 'Gift card',
          code: null,
          createdForOrder: order.code,
          note: null,
        }),
        expect.objectContaining({
          id: replacement.id,
          name: 'Replacement',
          code: null,
          createdForOrder: order.code,
          note: `Replaces wallet #${walletByCode.id}`,
        }),
      ]),
    );
    const byName = await adminClient.query(SEARCH_GIFT_CARDS, {
      term: 'Replacement',
    });
    expect(byName.giftCardWallets.items).toMatchObject([
      { id: replacement.id, name: 'Replacement' },
    ]);
    const { wallet } = await adminClient.query(GET_GIFT_CARD_DETAILS, {
      id: replacement.id,
    });
    expect(wallet).toEqual({
      id: replacement.id,
      code: null,
      createdForOrder: order.code,
      note: `Replaces wallet #${walletByCode.id}`,
    });
  });

  it('Delivers the funded gift cards when one card on the same line cannot be funded', async () => {
    await shopClient.asAnonymousUser();
    const activeOrder = await addItem(shopClient, 'T_5', 3);
    await shopClient.query(SET_GIFT_CARD_ORDER_CUSTOMER, {
      input: {
        emailAddress: 'partial-gift-card@example.com',
        firstName: 'Gift',
        lastName: 'Recipient',
      },
    });
    let issued = 0;
    giftCardForTest = () => ({
      cardCode: `partial-card-code-${++issued}`,
      price: issued === 2 ? MAGIC_NUMBER : 100,
    });
    try {
      const event = firstValueFrom(
        server.app
          .get(EventBus)
          .ofType(GiftCardsCreatedEvent)
          .pipe(
            filter(({ order }) => order.code === activeOrder.code),
            timeout({ first: 3000 }),
          ),
      );
      const [{ order, wallets }] = await Promise.all([
        event,
        createSettledOrder(shopClient, 1, false, []),
      ]);
      expect(wallets.map(({ code }) => code)).toEqual([
        'partial-card-code-1',
        'partial-card-code-3',
      ]);
      const { giftCardWallets } = await adminClient.query(SEARCH_GIFT_CARDS, {
        term: order.code,
      });
      expect(giftCardWallets.items).toMatchObject([
        { balance: 100 },
        { balance: 100 },
      ]);
    } finally {
      giftCardForTest = undefined;
    }
  });

  it('Keeps the hash out of both APIs and the order reference and note out of the Shop API', async () => {
    type WalletSchema = {
      wallet: { fields: { name: string }[] };
      filter: { inputFields: { name: string }[] };
    };
    const adminSchema =
      await adminClient.query<WalletSchema>(GET_WALLET_SCHEMA);
    const shopSchema = await shopClient.query<WalletSchema>(GET_WALLET_SCHEMA);
    expect(adminSchema.wallet.fields).not.toContainEqual({
      name: 'hashedCode',
    });
    for (const name of ['hashedCode', 'createdForOrder', 'note']) {
      expect(shopSchema.wallet.fields).not.toContainEqual({ name });
      expect(shopSchema.filter.inputFields).not.toContainEqual({ name });
    }
  });
});

const GET_SHOP_WALLET_BY_ID = gql`
  query GetShopWalletById($id: ID!) {
    wallet(id: $id) {
      id
      name
      code
      balance
      adjustments {
        items {
          amount
          description
        }
      }
    }
  }
`;

const GET_GIFT_CARD_DETAILS = gql`
  query GetGiftCardDetails($id: ID!) {
    wallet(id: $id) {
      id
      code
      createdForOrder
      note
    }
  }
`;

const SET_GIFT_CARD_ORDER_CUSTOMER = gql`
  mutation SetCustomerForOrder($input: CreateCustomerInput!) {
    setCustomerForOrder(input: $input) {
      ... on Order { id }
      ... on ErrorResult { errorCode message }
    }
  }
`;

const ADD_GIFT_CARD_PAYMENT = gql`
  mutation AddGiftCardPayment($metadata: JSON!) {
    addPaymentToOrder(input: { method: "store-credit", metadata: $metadata }) {
      ... on Order {
        id
        state
        payments { id }
      }
      ... on PaymentDeclinedError {
        errorCode
        paymentErrorMessage
      }
    }
  }
`;

const REFUND_GIFT_CARD_PAYMENT = gql`
  mutation RefundGiftCardPayment($input: RefundOrderInput!) {
    refundOrder(input: $input) {
      ... on Refund { state total metadata }
      ... on ErrorResult { errorCode message }
    }
  }
`;

const SEARCH_GIFT_CARDS = gql`
  query SearchGiftCards($term: String!) {
    giftCardWallets(options: { filter: { _or: [{name: {contains: $term}}, {createdForOrder: {contains: $term}}] } }) {
      items { id name code createdForOrder note balance }
      totalItems
    }
  }
`;

const GET_WALLET_SCHEMA = gql`
  query GetWalletSchema {
    wallet: __type(name: "Wallet") { fields { name } }
    filter: __type(name: "WalletListFilter") { inputFields { name } }
  }
`;

async function createGuestGiftCardOrder(emailAddress: string, variantId: ID) {
  await shopClient.asAnonymousUser();
  await addItem(shopClient, variantId, 1);
  const { setCustomerForOrder } = await shopClient.query(
    SET_GIFT_CARD_ORDER_CUSTOMER,
    {
      input: { emailAddress, firstName: 'Gift', lastName: 'Recipient' },
    },
  );
  expect(setCustomerForOrder.id).toBeDefined();
}

function getPersistedPayments(orderId: ID): Promise<Payment[]> {
  return server.app
    .get(TransactionalConnection)
    .getRepository(ctx, Payment)
    .findBy({
      order: { id: String(orderId).replace('T_', '') },
    });
}

/**
 * Creates a wallet for a given channel and adjusts the balance to 1000000.
 */
async function createWalletForChannel(
  setChannelToken: string,
): Promise<Wallet> {
  adminClient.setChannelToken(setChannelToken);
  const { createWallet: wallet } = await adminClient.query<
    { createWallet: Wallet },
    MutationCreateWalletArgs
  >(CREATE_WALLET, {
    input: {
      customerId: 1,
      name: `Wallet for ${setChannelToken}`,
    },
  });
  const { adjustBalanceForWallet: adjustedWallet } = await adminClient.query<
    { adjustBalanceForWallet: Wallet },
    MutationAdjustBalanceForWalletArgs
  >(ADJUST_BALANCE_FOR_WALLET, {
    input: {
      walletId: wallet.id,
      amount: 1000000,
      description: 'Adjusted by superadmin',
    },
  });
  return adjustedWallet;
}

async function createGiftCardWalletForChannel(
  setChannelToken: string,
): Promise<Wallet> {
  const eventBus = server.app.get(EventBus);
  const eventsPromise = firstValueFrom(
    eventBus.ofType(GiftCardsCreatedEvent).pipe(
      filter((event) => event.wallets.length > 0),
      take(1),
      toArray(),
    ),
  );

  shopClient.setChannelToken(setChannelToken);

  await createSettledOrder(shopClient, 1, true, [
    {
      id: 'T_6',
      quantity: 1,
    },
  ]);

  const events = await eventsPromise;

  return events[0].wallets[0] as any;
}

/**
 * Assign all products, product variants, payment methods, and shipping methods to channels 2 and 3,
 * so that they can be used in the tests.
 */
async function assignEntititesToChannels(channelIds: ID[]) {
  const channelService = server.app.get(ChannelService);
  await channelService.assignToChannels(ctx, Product, 1, channelIds);
  await channelService.assignToChannels(ctx, ProductVariant, 1, channelIds);
  await channelService.assignToChannels(ctx, PaymentMethod, 2, channelIds);
  await channelService.assignToChannels(ctx, ShippingMethod, 1, channelIds);
}

async function assignNewEntititesToChannels(channelIds: ID[]) {
  const channelService = server.app.get(ChannelService);
  const productVariantService = server.app.get(ProductVariantService);
  await channelService.assignToChannels(ctx, StockLocation, 1, channelIds);
  for (const channelId of channelIds) {
    await productVariantService.assignProductVariantsToChannel(ctx, {
      channelId,
      productVariantIds: [6],
    });
  }
  await channelService.assignToChannels(ctx, Product, 3, channelIds);
  await channelService.assignToChannels(ctx, PaymentMethod, 2, channelIds);
  await channelService.assignToChannels(ctx, PaymentMethod, 1, channelIds);
  await channelService.assignToChannels(ctx, ShippingMethod, 1, channelIds);
}

async function createActiveOrderForChannel(token: string, id = 'T_1') {
  shopClient.setChannelToken(token);

  await shopClient.asUserWithCredentials('hayden.zieme12@hotmail.com', 'test');

  await addItem(shopClient, id, 1);

  const transitionRes1 = await proceedToArrangingPayment(shopClient, 1, {
    input: {
      fullName: 'Martinho Pinelabio',
      streetLine1: 'Verzetsstraat',
      streetLine2: '12a',
      city: 'Liwwa',
      postalCode: '8923CP',
      countryCode: 'NL',
    },
  });
  expect((transitionRes1 as any)?.errorCode).toBeUndefined();
}
