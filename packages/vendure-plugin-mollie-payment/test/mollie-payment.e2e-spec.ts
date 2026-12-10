/* eslint-disable @typescript-eslint/no-non-null-assertion */

import path from 'node:path';
import { OrderStatus } from '@mollie/api-client';
import {
  ChannelService,
  EventBus,
  LanguageCode,
  Logger,
  mergeConfig,
  Order,
  OrderPlacedEvent,
  OrderService,
  RequestContext,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  E2E_DEFAULT_CHANNEL_TOKEN,
  SimpleGraphQLClient,
  TestServer,
} from '@vendure/testing';
import gql from 'graphql-tag';
import nock from 'nock';
import fetch from 'node-fetch';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { MolliePlugin } from '../src';
import { molliePaymentHandler } from '../src/mollie.handler';
import { initialData } from './fixtures/e2e-initial-data';
import { mollieMockData } from './fixtures/mollie-mock-data';
import {
  createPaymentMethodDocument,
  getCustomerListDocument,
  getOrderPaymentsDocument,
  settlePaymentDocument,
  updateProductVariantsDocument,
} from './graphql/admin-definitions';
import { testOrderFragment } from './graphql/fragments-shop';
import { FragmentOf, ResultOf } from './graphql/graphql-admin';
import {
  createMolliePaymentIntentDocument,
  getMolliePaymentMethodsDocument,
  syncMolliePaymentStatusDocument,
} from './graphql/shared-definitions';
import {
  addItemToOrderDocument,
  adjustOrderLineDocument,
  applyCouponCodeDocument,
  getOrderByCodeDocument,
} from './graphql/shop-definitions';
import {
  addManualPayment,
  createFixedDiscountCoupon,
  createFreeShippingCoupon,
  proceedToArrangingPayment,
  refundOrderLine,
  setShipping,
  testPaymentEligibilityChecker,
} from './payment-helpers';
import { TEST_SETUP_TIMEOUT_MS, testConfig } from './test-config';

let shopClient: SimpleGraphQLClient;
let adminClient: SimpleGraphQLClient;
let server: TestServer;
let started = false;
let customers: ResultOf<typeof getCustomerListDocument>['customers']['items'];
let order: FragmentOf<typeof testOrderFragment>;
let serverPort: number;
const SURCHARGE_AMOUNT = -20000;
// Exceeds the default OrderByCodeAccessStrategy anonymous access duration of 2 hours.
const EXPIRED_ORDER_AGE_MS = 3 * 60 * 60 * 1000;

describe('Mollie payments', () => {
  beforeAll(async () => {
    const devConfig = mergeConfig(testConfig(), {
      plugins: [MolliePlugin.init({ vendureHost: mollieMockData.host })],
      paymentOptions: {
        paymentMethodEligibilityCheckers: [testPaymentEligibilityChecker],
      },
    });
    const env = createTestEnvironment(devConfig);
    serverPort = devConfig.apiOptions.port;
    shopClient = env.shopClient;
    adminClient = env.adminClient;
    server = env.server;
    await server.init({
      initialData,
      productsCsvPath: path.join(
        __dirname,
        'fixtures/e2e-products-minimal.csv',
      ),
      customerCount: 2,
    });
    started = true;
    await adminClient.asSuperAdmin();
    ({
      customers: { items: customers },
    } = await adminClient.query(getCustomerListDocument, {
      options: {
        take: 2,
      },
    }));
    const { createPaymentMethod } = await adminClient.query(
      createPaymentMethodDocument,
      {
        input: {
          code: mollieMockData.methodCode,
          enabled: true,
          checker: {
            code: testPaymentEligibilityChecker.code,
            arguments: [],
          },
          handler: {
            code: molliePaymentHandler.code,
            arguments: [
              { name: 'redirectUrl', value: mollieMockData.redirectUrl },
              { name: 'apiKey', value: mollieMockData.apiKey },
            ],
          },
          translations: [
            {
              languageCode: LanguageCode.en,
              name: 'Mollie payment test',
              description: 'This is a Mollie test payment method',
            },
          ],
        },
      },
    );
    expect(createPaymentMethod.code).toBe(mollieMockData.methodCode);
  }, TEST_SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await server.destroy();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('Should start successfully', () => {
    expect(started).toEqual(true);
    expect(customers).toHaveLength(2);
  });

  describe('Payment intent creation', () => {
    it('Should prepare an order', async () => {
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { addItemToOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_5',
          quantity: 10,
        },
      );
      order = addItemToOrder as FragmentOf<typeof testOrderFragment>;
      // Add surcharge
      const ctx = new RequestContext({
        apiType: 'admin',
        isAuthorized: true,
        authorizedAsOwnerOnly: false,
        channel: await server.app.get(ChannelService).getDefaultChannel(),
      });
      await server.app
        .get(OrderService)
        .addSurchargeToOrder(ctx, order.id.replace('T_', ''), {
          description: 'Negative test surcharge',
          listPrice: SURCHARGE_AMOUNT,
        });
      expect(order.code).toBeDefined();
    });

    it('Should fail to create payment intent without shippingmethod', async () => {
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { createMolliePaymentIntent: result } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
          },
        },
      );
      expect(result.errorCode).toBe('ORDER_PAYMENT_STATE_ERROR');
    });

    it('Should fail to get payment url when items are out of stock', async () => {
      let { updateProductVariants } = await adminClient.query(
        updateProductVariantsDocument,
        {
          input: {
            id: 'T_5',
            trackInventory: 'TRUE',
            outOfStockThreshold: 0,
            stockOnHand: 1,
          },
        },
      );
      expect(updateProductVariants[0].stockOnHand).toBe(1);
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      await setShipping(shopClient);
      const { createMolliePaymentIntent: result } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
          },
        },
      );
      expect(result.message).toContain(
        'insufficient stock of Pinelab stickers',
      );
      // Set stock back to not tracking
      ({ updateProductVariants } = await adminClient.query(
        updateProductVariantsDocument,
        {
          input: {
            id: 'T_5',
            trackInventory: 'FALSE',
          },
        },
      ));
      expect(updateProductVariants[0].trackInventory).toBe('FALSE');
    });

    it('Should get payment url without Mollie method', async () => {
      let mollieRequest: any | undefined;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      const { createMolliePaymentIntent } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
            redirectUrl: 'given-storefront-redirect-url',
            locale: 'nl_NL',
          },
        },
      );
      expect(createMolliePaymentIntent).toEqual({
        url: 'https://www.mollie.com/checkout/select-method/mock-payment',
      });
      expect(mollieRequest?.description).toEqual(order.code);
      expect(mollieRequest?.redirectUrl).toEqual(
        'given-storefront-redirect-url',
      );
      expect(mollieRequest?.locale).toEqual('nl_NL');
      expect(mollieRequest?.captureMode).toEqual('automatic'); // Default should be automatic
      expect(mollieRequest?.webhookUrl).toEqual(
        `${mollieMockData.host}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
      );
      expect(mollieRequest?.amount?.value).toBe('1009.88');
      expect(mollieRequest?.amount?.currency).toBe('USD');
      expect(mollieRequest.lines[0].vatAmount.value).toEqual('199.98');
      const totalLineAmount =
        mollieRequest?.lines?.reduce(
          (sum: number, line: any) => sum + Number(line.totalAmount.value),
          0,
        ) ?? 0;
      // Sum of lines should equal order total
      expect(mollieRequest.amount.value).toEqual(totalLineAmount.toFixed(2));
    });

    it('Should use fallback redirect appended with order code, when no redirect is given', async () => {
      let mollieRequest: any | undefined;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      await shopClient.query(createMolliePaymentIntentDocument, {
        input: {
          paymentMethodCode: mollieMockData.methodCode,
        },
      });
      expect(mollieRequest?.redirectUrl).toEqual(
        `${mollieMockData.redirectUrl}/${order.code}`,
      );
    });

    it('Should get payment url with Mollie method', async () => {
      nock('https://api.mollie.com/')
        .post('/v2/payments')
        .reply(200, mollieMockData.molliePaymentResponse);
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      await setShipping(shopClient);
      const { createMolliePaymentIntent } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
            molliePaymentMethodCode: 'ideal',
          },
        },
      );
      expect(createMolliePaymentIntent).toEqual({
        url: 'https://www.mollie.com/checkout/select-method/mock-payment',
      });
    });

    it('Should not allow creating intent if payment method is not eligible', async () => {
      // Set quantity to 9, which is not allowe by our test eligibility checker
      await shopClient.query(adjustOrderLineDocument, {
        orderLineId: order.lines[0].id,
        quantity: 9,
      });
      let mollieRequest: any | undefined;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      const { createMolliePaymentIntent } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
            redirectUrl: 'given-storefront-redirect-url',
          },
        },
      );
      expect(createMolliePaymentIntent.errorCode).toBe(
        'INELIGIBLE_PAYMENT_METHOD_ERROR',
      );
      expect(createMolliePaymentIntent.message).toContain(
        'is not eligible for order',
      );
    });

    it('Should get payment url with deducted amount if a payment is already made', async () => {
      // Change quantity back to 10
      await shopClient.query(adjustOrderLineDocument, {
        orderLineId: order.lines[0].id,
        quantity: 10,
      });
      let mollieRequest: any | undefined;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      await addManualPayment(server, 1, 10000);
      await shopClient.query(createMolliePaymentIntentDocument, {
        input: {
          paymentMethodCode: mollieMockData.methodCode,
        },
      });
      expect(mollieRequest?.amount?.value).toBe('909.88'); // minus 100,00 from manual payment
      const totalLineAmount =
        mollieRequest?.lines?.reduce(
          (sum: number, line: any) => sum + Number(line.totalAmount.value),
          0,
        ) ?? 0;
      // This is the line that deducts the amount from payment that was already made
      const priceDeductionLine = mollieRequest.lines?.find(
        (line: any) => line.totalAmount.value < 0,
      );
      expect(priceDeductionLine?.type).toBe('store_credit');
      // Sum of lines should equal order total
      expect(mollieRequest.amount.value).toEqual(totalLineAmount.toFixed(2));
    });

    it('Should create intent as admin', async () => {
      nock('https://api.mollie.com/')
        .post('/v2/payments')
        .reply(200, mollieMockData.molliePaymentResponse);
      // Admin API passes order ID, and no payment method code
      const { createMolliePaymentIntent: intent } = await adminClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            orderId: '1',
          },
        },
      );
      expect(intent.url).toBe(
        mollieMockData.molliePaymentResponse._links.checkout.href,
      );
    });

    it('Should get available paymentMethods', async () => {
      nock('https://api.mollie.com/')
        .get('/v2/methods?resource=payments')
        .reply(200, mollieMockData.molliePaymentMethodsResponse);
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { molliePaymentMethods } = await shopClient.query(
        getMolliePaymentMethodsDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
          },
        },
      );
      const method = molliePaymentMethods[0];
      expect(method.code).toEqual('ideal');
      expect(method.minimumAmount).toBeDefined();
      expect(method.maximumAmount).toBeDefined();
      expect(method.image).toBeDefined();
    });

    it('Transitions to PaymentSettled for orders with a total of $0', async () => {
      await shopClient.asUserWithCredentials(customers[1].emailAddress, 'test');
      const { addItemToOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_1',
          quantity: 1,
        },
      );
      await setShipping(shopClient);
      // Discount the order so it has a total of $0
      await createFixedDiscountCoupon(adminClient, 156880, 'DISCOUNT_ORDER');
      await createFreeShippingCoupon(adminClient, 'FREE_SHIPPING');
      await shopClient.query(applyCouponCodeDocument, {
        couponCode: 'DISCOUNT_ORDER',
      });
      await shopClient.query(applyCouponCodeDocument, {
        couponCode: 'FREE_SHIPPING',
      });
      // Create payment intent
      const { createMolliePaymentIntent: intent } = await shopClient.query(
        createMolliePaymentIntentDocument,
        {
          input: {
            paymentMethodCode: mollieMockData.methodCode,
            redirectUrl: 'https://my-storefront.io/order-confirmation',
          },
        },
      );
      const { orderByCode } = await shopClient.query(getOrderByCodeDocument, {
        code: addItemToOrder.code,
      });
      expect(intent.url).toBe('https://my-storefront.io/order-confirmation');
      expect(orderByCode.totalWithTax).toBe(0);
      expect(orderByCode.state).toBe('PaymentSettled');
    });
  });

  describe('Handle standard payment methods', () => {
    it('Should transition to ArrangingPayment when partially paid', async () => {
      nock('https://api.mollie.com/')
        .get(`/v2/payments/${mollieMockData.molliePaymentResponse.id}`)
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          // Mollie says: Only 20.00 was paid
          amount: { value: '20.00', currency: 'EUR' },
          description: order.code,
          status: OrderStatus.paid,
        });
      await fetch(
        `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
        {
          method: 'post',
          body: JSON.stringify({ id: mollieMockData.molliePaymentResponse.id }),
          headers: { 'Content-Type': 'application/json' },
        },
      );
      const { order: adminOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        {
          id: order?.id,
        },
      );
      expect(adminOrder.state).toBe('ArrangingPayment');
    });

    let orderPlacedEvent: OrderPlacedEvent | undefined;

    it('Should place order after paying outstanding amount', async () => {
      server.app
        .get(EventBus)
        .ofType(OrderPlacedEvent)
        .subscribe((event) => {
          orderPlacedEvent = event;
        });
      nock('https://api.mollie.com/')
        .get('/v2/payments/tr_outstandingPayment')
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          id: 'tr_outstandingPayment',
          // Add a payment of remaining 1089.90
          amount: { value: '1089.90', currency: 'EUR' }, // 1109.90 minus the previously paid 20.00 = 1089.90
          description: order.code,
          status: OrderStatus.paid,
        });
      await sendWebhook('tr_outstandingPayment');
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { orderByCode } = await shopClient.query(getOrderByCodeDocument, {
        code: order.code,
      });
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      order = orderByCode!;
      expect(order.state).toBe('PaymentSettled');
      expect(order.payments).toHaveLength(3);
      expect(order.payments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            transactionId: mollieMockData.molliePaymentResponse.id,
            amount: 2000,
          }),
          expect.objectContaining({
            transactionId: 'tr_outstandingPayment',
            amount: 108990,
          }),
        ]),
      );
    });

    it('Should log error when order is paid again with a another payment', async () => {
      const errorLogSpy = vi.spyOn(Logger, 'error');
      nock('https://api.mollie.com/')
        .get(`/v2/payments/tr_newMockId`)
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          id: 'tr_newMockId',
          amount: { value: '100', currency: 'EUR' }, // Try to pay another 100
          description: order.code,
          status: OrderStatus.paid,
        });
      await fetch(
        `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
        {
          method: 'post',
          body: JSON.stringify({ id: 'tr_newMockId' }),
          headers: { 'Content-Type': 'application/json' },
        },
      );
      const logMessage = errorLogSpy.mock.calls?.[0]?.[0];
      expect(logMessage).toBe(
        `Order '${order.code}' is already paid. Mollie payment 'tr_newMockId' should be refunded.`,
      );
    });

    it('Should have preserved original languageCode ', () => {
      // We've set the languageCode to 'nl' in the mock response's metadata
      expect(orderPlacedEvent?.ctx.languageCode).toBe('nl');
    });

    it('Resulting events should have a ctx.req ', () => {
      // We've set the languageCode to 'nl' in the mock response's metadata
      expect(orderPlacedEvent?.ctx?.req).toBeDefined();
    });

    it('Should have Mollie metadata on payment', async () => {
      const {
        order: { payments },
      } = await adminClient.query(getOrderPaymentsDocument, { id: order.id });
      const metadata = payments[1].metadata;
      expect(metadata.mode).toBe(mollieMockData.molliePaymentResponse.mode);
      expect(metadata.profileId).toBe(
        mollieMockData.molliePaymentResponse.profileId,
      );
      expect(metadata.authorizedAt).toEqual(
        mollieMockData.molliePaymentResponse.authorizedAt,
      );
      expect(metadata.paidAt).toEqual(
        mollieMockData.molliePaymentResponse.paidAt,
      );
    });

    it('Should fail to refund', async () => {
      nock('https://api.mollie.com/')
        .get(`/v2/payments/${mollieMockData.molliePaymentResponse.id}`)
        .reply(200, mollieMockData.molliePaymentResponse);
      nock('https://api.mollie.com/')
        .post('/v2/payments/tr_mockPayment/refunds')
        .reply(200, { status: 'failed', resource: 'payment' });
      const refund = await refundOrderLine(
        adminClient,
        order.lines[0].id,
        1,
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        order.payments!.find(
          (p) => p.transactionId === mollieMockData.molliePaymentResponse.id,
        )!.id,
        SURCHARGE_AMOUNT,
      );
      expect(refund.state).toBe('Failed');
    });

    it('Should successfully refund the Mollie payment', async () => {
      let mollieRequest: any;
      nock('https://api.mollie.com/')
        .get('/v2/payments/tr_outstandingPayment')
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          id: 'tr_outstandingPayment',
        });
      nock('https://api.mollie.com/')
        .post('/v2/payments/tr_outstandingPayment/refunds', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, { status: 'pending', resource: 'payment' });
      const refund = await refundOrderLine(
        adminClient,
        order.lines[0].id,
        10,
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        order.payments!.find(
          (p) => p.transactionId === 'tr_outstandingPayment',
        )!.id,
        SURCHARGE_AMOUNT,
      );
      expect(mollieRequest?.amount.value).toBe('999.90'); // Only refund mollie amount, not the gift card
      expect(refund.total).toBe(99990);
      expect(refund.state).toBe('Settled');
    });
  });

  describe('Cancelled orders', () => {
    it('Does not log an error when a cancelled order receives a payment notification for an already recorded transactionId', async () => {
      // Cancel the paid order, then replay the notification for its recorded Mollie transaction.
      const transactionId = mollieMockData.molliePaymentResponse.id;
      const { cancelOrder } = await adminClient.query(cancelOrderDocument, {
        input: { orderId: order.id },
      });
      expect(cancelOrder.state).toBe('Cancelled');
      expect(cancelOrder.payments).toEqual(
        expect.arrayContaining([expect.objectContaining({ transactionId })]),
      );
      const errorLogSpy = vi
        .spyOn(Logger, 'error')
        .mockImplementation(() => undefined);
      onTestFinished(() => errorLogSpy.mockRestore());
      nock('https://api.mollie.com/')
        .get(`/v2/payments/${transactionId}`)
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          description: order.code,
          status: OrderStatus.paid,
        });
      const response = await fetch(
        `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
        {
          method: 'post',
          body: JSON.stringify({ id: transactionId }),
          headers: { 'Content-Type': 'application/json' },
        },
      );
      expect(response.ok).toBe(true);
      expect(errorLogSpy).not.toHaveBeenCalled();
    });

    it('Logs an error when a cancelled order receives payment with a new transaction ID', async () => {
      // Send a second Mollie payment for the placed, paid, and cancelled order from the test above.
      const { order: cancelledOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        {
          id: order.id,
        },
      );
      expect(cancelledOrder.state).toBe('Cancelled');
      expect(cancelledOrder.payments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            transactionId: mollieMockData.molliePaymentResponse.id,
          }),
        ]),
      );
      expect(
        cancelledOrder.payments.some(
          (payment) => payment.transactionId === 'tr_newCancelledPayment',
        ),
      ).toBe(false);
      const errorLogSpy = vi
        .spyOn(Logger, 'error')
        .mockImplementation(() => undefined);
      onTestFinished(() => errorLogSpy.mockRestore());
      nock('https://api.mollie.com/')
        .get('/v2/payments/tr_newCancelledPayment')
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          id: 'tr_newCancelledPayment',
          description: order.code,
          status: OrderStatus.paid,
        });
      const response = await fetch(
        `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
        {
          method: 'post',
          body: JSON.stringify({ id: 'tr_newCancelledPayment' }),
          headers: { 'Content-Type': 'application/json' },
        },
      );
      expect(response.ok).toBe(true);
      expect(errorLogSpy).toHaveBeenCalledWith(
        `Order '${order.code}' is already paid. Mollie payment 'tr_newCancelledPayment' should be refunded.`,
        'MolliePlugin',
      );
    });

    it('Retains the error when an unplaced cancelled order receives an unrecorded payment', async () => {
      // Keep coverage for orders cancelled before placement, which bypass the duplicate-payment check.
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { addItemToOrder: unpaidOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_1',
          quantity: 1,
        },
      );
      const { cancelOrder } = await adminClient.query(cancelOrderDocument, {
        input: { orderId: unpaidOrder.id },
      });
      expect(cancelOrder.state).toBe('Cancelled');
      expect(cancelOrder.orderPlacedAt).toBeNull();
      expect(cancelOrder.payments).toEqual([]);
      const errorLogSpy = vi
        .spyOn(Logger, 'error')
        .mockImplementation(() => undefined);
      onTestFinished(() => errorLogSpy.mockRestore());
      nock('https://api.mollie.com/')
        .get('/v2/payments/tr_unrecorded')
        .reply(200, {
          ...mollieMockData.molliePaymentResponse,
          id: 'tr_unrecorded',
          description: unpaidOrder.code,
          status: OrderStatus.paid,
        });
      const response = await fetch(
        `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
        {
          method: 'post',
          body: JSON.stringify({ id: 'tr_unrecorded' }),
          headers: { 'Content-Type': 'application/json' },
        },
      );
      expect(response.ok).toBe(true);
      expect(errorLogSpy).toHaveBeenCalledWith(
        `Order '${unpaidOrder.code}' is 'Cancelled', but was paid for with 'tr_unrecorded'. Payment 'tr_unrecorded' should be refunded.`,
        'MolliePlugin',
      );
    });
  });

  describe('Handle pay-later with manual capture', () => {
    it('Should prepare a new order', async () => {
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { addItemToOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_1',
          quantity: 2,
        },
      );
      order = addItemToOrder as FragmentOf<typeof testOrderFragment>;
      await setShipping(shopClient);
      expect(order.code).toBeDefined();
    });

    it('Should create payment intent with immediateCapture = false', async () => {
      let mollieRequest: any;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      await shopClient.query(createMolliePaymentIntentDocument, {
        input: {
          immediateCapture: false,
        },
      });
      expect(mollieRequest.captureMode).toBe('manual');
    });

    it('Should not allow setting immediateCapture=false via client input, when it is already set on the plugin level to true', async () => {
      const originalImmediateCapture = MolliePlugin.options.immediateCapture;
      MolliePlugin.options.immediateCapture = true;
      const logSpy = vi.spyOn(Logger, 'warn');
      onTestFinished(() => {
        // Revert back to plugin setting for next test
        MolliePlugin.options.immediateCapture = originalImmediateCapture;
        logSpy.mockClear();
      });
      let mollieRequest: any;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      await shopClient.query(createMolliePaymentIntentDocument, {
        input: {
          immediateCapture: false,
        },
      });
      expect(logSpy.mock.calls?.[0]?.[0]).toContain(
        `'immediateCapture' is overridden by the plugin options to 'true'`,
      );
      expect(mollieRequest.captureMode).toBe('automatic');
    });

    it('Should not allow setting immediateCapture=true via client input, when it is already set on the plugin level to false', async () => {
      MolliePlugin.options.immediateCapture = false;
      const logSpy = vi.spyOn(Logger, 'warn');
      let mollieRequest: any;
      nock('https://api.mollie.com/')
        .post('/v2/payments', (body) => {
          mollieRequest = body;
          return true;
        })
        .reply(200, mollieMockData.molliePaymentResponse);
      await shopClient.query(createMolliePaymentIntentDocument, {
        input: {
          immediateCapture: true,
        },
      });
      MolliePlugin.options.immediateCapture = undefined; // Reset again for next test
      expect(logSpy.mock.calls?.[0]?.[0]).toContain(
        `'immediateCapture' is overridden by the plugin options to 'false'`,
      );
      expect(mollieRequest.captureMode).toBe('manual');
    });

    it('Should authorize payment with immediateCapture = false', async () => {
      mockPaymentStatus(
        order.code,
        'tr_manualCapture',
        '3127.60',
        OrderStatus.authorized,
      );
      expect((await sendWebhook('tr_manualCapture')).ok).toBe(true);
      const { orderByCode } = await shopClient.query(getOrderByCodeDocument, {
        code: order.code,
      });
      order = orderByCode!;
      expect(order.state).toBe('PaymentAuthorized');
    });

    it('Should settle payment via settlePayment mutation', async () => {
      mockPaymentStatus(
        order.code,
        'tr_manualCapture',
        '3127.60',
        OrderStatus.authorized,
      );
      // Mock the createCapture call
      let createCaptureRequest: any;
      nock('https://api.mollie.com/')
        .post('/v2/payments/tr_manualCapture/captures', (body) => {
          createCaptureRequest = body;
          return true;
        })
        .reply(200, {
          status: 'pending',
          id: 'cpt_mockCapture',
          resource: 'capture',
        });
      // Mock the getCapture call
      nock('https://api.mollie.com/')
        .get('/v2/payments/tr_manualCapture/captures/cpt_mockCapture')
        .reply(200, {
          status: 'succeeded',
          id: 'cpt_mockCapture',
          resource: 'capture',
        });
      await adminClient.query(settlePaymentDocument, {
        id: order.payments![0].id,
      });
      const { orderByCode } = await shopClient.query(getOrderByCodeDocument, {
        code: order.code,
      });
      order = orderByCode!;
      expect(createCaptureRequest.amount.value).toBe('3127.60'); // Full amount
      expect(order.state).toBe('PaymentSettled');
    });
  });

  describe('Access to settled orders when syncing payment status', () => {
    let settledOrderCode: string;

    beforeEach(async () => {
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { addItemToOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_1',
          quantity: 1,
        },
      );
      settledOrderCode = (
        addItemToOrder as FragmentOf<typeof testOrderFragment>
      ).code;
      // Set up an already settled order, without invoking Mollie.
      await server.app
        .get(TransactionalConnection)
        .rawConnection.getRepository(Order)
        .update(
          { code: settledOrderCode },
          { state: 'PaymentSettled', active: false, orderPlacedAt: new Date() },
        );
      await shopClient.asAnonymousUser();
    });

    it('Allows a guest to retrieve a recently settled order', async () => {
      const { syncMolliePaymentStatus } = await shopClient.query<any>(
        syncMolliePaymentStatusDocument,
        {
          orderCode: settledOrderCode,
        },
      );
      expect(syncMolliePaymentStatus.code).toBe(settledOrderCode);
      expect(syncMolliePaymentStatus.state).toBe('PaymentSettled');
    });

    it('Allows an administrator to sync a settled order through the Admin API', async () => {
      const { syncMolliePaymentStatus } = await adminClient.query<any>(
        syncMolliePaymentStatusDocument,
        {
          orderCode: settledOrderCode,
        },
      );
      expect(syncMolliePaymentStatus.code).toBe(settledOrderCode);
      expect(syncMolliePaymentStatus.state).toBe('PaymentSettled');
    });

    it('Refuses guest access to an order settled three hours ago', async () => {
      await server.app
        .get(TransactionalConnection)
        .rawConnection.getRepository(Order)
        .update(
          { code: settledOrderCode },
          { orderPlacedAt: new Date(Date.now() - EXPIRED_ORDER_AGE_MS) },
        );
      await expect(
        shopClient.query(syncMolliePaymentStatusDocument, {
          orderCode: settledOrderCode,
        }),
      ).rejects.toThrow(/not currently authorized/i);
    });

    it('Allows a customer to retrieve their own settled order after the guest access window', async () => {
      await server.app
        .get(TransactionalConnection)
        .rawConnection.getRepository(Order)
        .update(
          { code: settledOrderCode },
          { orderPlacedAt: new Date(Date.now() - EXPIRED_ORDER_AGE_MS) },
        );
      await shopClient.asUserWithCredentials(customers[0].emailAddress, 'test');
      const { syncMolliePaymentStatus } = await shopClient.query<any>(
        syncMolliePaymentStatusDocument,
        {
          orderCode: settledOrderCode,
        },
      );
      expect(syncMolliePaymentStatus.code).toBe(settledOrderCode);
      expect(syncMolliePaymentStatus.state).toBe('PaymentSettled');
    });

    it('Refuses access to a settled order belonging to another customer', async () => {
      await shopClient.asUserWithCredentials(customers[1].emailAddress, 'test');
      await expect(
        shopClient.query(syncMolliePaymentStatusDocument, {
          orderCode: settledOrderCode,
        }),
      ).rejects.toThrow(/not currently authorized/i);
    });
  });

  describe.each(['Shop API', 'Admin API'])(
    'Force status update when no webhook is received (%s)',
    (api) => {
      it('Should prepare a new order', async () => {
        await shopClient.asUserWithCredentials(
          customers[0].emailAddress,
          'test',
        );
        const { addItemToOrder } = await shopClient.query(
          addItemToOrderDocument,
          {
            productVariantId: 'T_1',
            quantity: 2,
          },
        );
        order = addItemToOrder as FragmentOf<typeof testOrderFragment>;
        await setShipping(shopClient);
        expect(order.totalWithTax).toBe(311760);
        expect(order.code).toBeDefined();
        expect(order.state).toBe('AddingItems');
      });

      // Instead of receiving a webhook, we make Vendure fetch payments from Mollie manually and update the order status accordingly
      it('Syncs status based on Mollie payment', async () => {
        const transactionId =
          api === 'Shop API' ? 'tr_syncShop' : 'tr_syncAdmin';
        // Mock the payments list endpoint (used by iterator to find payments for the order)
        nock('https://api.mollie.com/')
          .get('/v2/payments')
          .query(true)
          .reply(200, {
            count: 1,
            _embedded: {
              payments: [
                {
                  ...mollieMockData.molliePaymentResponse,
                  id: transactionId,
                  description: order.code,
                  status: OrderStatus.paid,
                },
              ],
            },
            _links: {
              self: {
                href: 'https://api.mollie.com/v2/payments',
                type: 'application/hal+json',
              },
            },
          });
        // Mock the individual payment GET endpoint (used by handleMolliePaymentStatus to get the payment details)
        nock('https://api.mollie.com/')
          .get(`/v2/payments/${transactionId}`)
          .reply(200, {
            ...mollieMockData.molliePaymentResponse,
            id: transactionId,
            description: order.code,
            status: OrderStatus.paid,
            amount: { value: '3127.60', currency: 'EUR' },
          });
        // Call the same mutation through either public API.
        const client = api === 'Admin API' ? adminClient : shopClient;
        const { syncMolliePaymentStatus } = await client.query<any>(
          syncMolliePaymentStatusDocument,
          {
            orderCode: order.code,
          },
        );
        expect(syncMolliePaymentStatus.state).toBe('PaymentSettled');
        expect(syncMolliePaymentStatus.code).toBe(order.code);
      });
    },
  );

  describe('Repeated payment status updates', () => {
    let paymentOrder: FragmentOf<typeof testOrderFragment>;

    beforeEach(async () => {
      await shopClient.asUserWithCredentials(customers[1].emailAddress, 'test');
      const { addItemToOrder } = await shopClient.query(
        addItemToOrderDocument,
        {
          productVariantId: 'T_1',
          quantity: 2,
        },
      );
      paymentOrder = addItemToOrder as FragmentOf<typeof testOrderFragment>;
      await setShipping(shopClient);
    });

    afterEach(async () => {
      await adminClient.query(cancelOrderDocument, {
        input: { orderId: paymentOrder.id },
      });
    });

    it('Records a repeated partial payment webhook only once', async () => {
      const transactionId = 'tr_repeatedPartial';
      mockPaymentStatus(
        paymentOrder.code,
        transactionId,
        '20.00',
        OrderStatus.paid,
        2,
      );
      expect((await sendWebhook(transactionId)).ok).toBe(true);
      expect((await sendWebhook(transactionId)).ok).toBe(true);
      const { order: updatedOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        {
          id: paymentOrder.id,
        },
      );
      expect(updatedOrder.state).toBe('ArrangingPayment');
      expect(updatedOrder.payments).toEqual([
        expect.objectContaining({
          transactionId,
          amount: 2000,
          state: 'Settled',
        }),
      ]);
    });

    it('Records distinct partial payments and settles the remaining balance', async () => {
      mockPaymentStatus(
        paymentOrder.code,
        'tr_firstPartial',
        '20.00',
        OrderStatus.paid,
      );
      expect((await sendWebhook('tr_firstPartial')).ok).toBe(true);
      mockPaymentStatus(
        paymentOrder.code,
        'tr_secondPartial',
        '3107.60',
        OrderStatus.paid,
      );
      expect((await sendWebhook('tr_secondPartial')).ok).toBe(true);
      const { order: updatedOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        { id: paymentOrder.id },
      );
      expect(updatedOrder.state).toBe('PaymentSettled');
      expect(updatedOrder.totalWithTax).toBe(312760);
      expect(updatedOrder.payments).toHaveLength(2);
      expect(updatedOrder.payments).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            transactionId: 'tr_firstPartial',
            amount: 2000,
            state: 'Settled',
          }),
          expect.objectContaining({
            transactionId: 'tr_secondPartial',
            amount: 310760,
            state: 'Settled',
          }),
        ]),
      );
    });

    it('Records concurrent duplicate partial payment webhooks only once', async () => {
      await proceedToArrangingPayment(shopClient);
      const transactionId = 'tr_concurrentPartial';
      mockPaymentStatus(
        paymentOrder.code,
        transactionId,
        '20.00',
        OrderStatus.paid,
        2,
      );
      const responses = await Promise.all([
        sendWebhook(transactionId),
        sendWebhook(transactionId),
      ]);
      expect(responses.map((response) => response.status)).toEqual([201, 201]);
      const { order: updatedOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        {
          id: paymentOrder.id,
        },
      );
      expect(updatedOrder.state).toBe('ArrangingPayment');
      expect(updatedOrder.payments).toEqual([
        expect.objectContaining({
          transactionId,
          amount: 2000,
          state: 'Settled',
        }),
      ]);
    });

    it('Does not record a partial payment again when synced manually', async () => {
      const transactionId = 'tr_syncedPartial';
      mockPaymentStatus(
        paymentOrder.code,
        transactionId,
        '20.00',
        OrderStatus.paid,
        2,
      );
      expect((await sendWebhook(transactionId)).ok).toBe(true);
      nock('https://api.mollie.com/')
        .get('/v2/payments')
        .query(true)
        .reply(200, {
          count: 1,
          _embedded: {
            payments: [
              {
                ...mollieMockData.molliePaymentResponse,
                id: transactionId,
                description: paymentOrder.code,
                status: OrderStatus.paid,
              },
            ],
          },
          _links: { self: { href: 'https://api.mollie.com/v2/payments' } },
        });
      await adminClient.query(syncMolliePaymentStatusDocument, {
        orderCode: paymentOrder.code,
      });
      const { order: updatedOrder } = await adminClient.query(
        getOrderPaymentsDocument,
        {
          id: paymentOrder.id,
        },
      );
      expect(updatedOrder.payments).toEqual([
        expect.objectContaining({
          transactionId,
          amount: 2000,
          state: 'Settled',
        }),
      ]);
    });

    it.each([
      {
        transactionId: 'tr_capturedFullPayment',
        value: '3127.60',
        amount: 312760,
        authorizedState: 'PaymentAuthorized',
        capturedState: 'PaymentSettled',
      },
      {
        transactionId: 'tr_capturedPartialPayment',
        value: '20.00',
        amount: 2000,
        authorizedState: 'ArrangingPayment',
        capturedState: 'ArrangingPayment',
      },
    ])(
      'Settles the existing authorized payment when Mollie reports it captured ($transactionId)',
      async ({
        transactionId,
        value,
        amount,
        authorizedState,
        capturedState,
      }) => {
        mockPaymentStatus(
          paymentOrder.code,
          transactionId,
          value,
          OrderStatus.authorized,
          2,
        );
        expect((await sendWebhook(transactionId)).ok).toBe(true);
        const { order: authorizedOrder } = await adminClient.query(
          getOrderPaymentsDocument,
          {
            id: paymentOrder.id,
          },
        );
        expect(authorizedOrder.state).toBe(authorizedState);
        expect(authorizedOrder.payments).toEqual([
          expect.objectContaining({
            transactionId,
            amount,
            state: 'Authorized',
          }),
        ]);
        expect((await sendWebhook(transactionId)).ok).toBe(true);
        mockPaymentStatus(
          paymentOrder.code,
          transactionId,
          value,
          OrderStatus.paid,
          3,
        );
        expect((await sendWebhook(transactionId)).ok).toBe(true);
        expect((await sendWebhook(transactionId)).ok).toBe(true);
        const { order: capturedOrder } = await adminClient.query(
          getOrderPaymentsDocument,
          {
            id: paymentOrder.id,
          },
        );
        expect(capturedOrder.state).toBe(capturedState);
        expect(capturedOrder.payments).toEqual([
          expect.objectContaining({
            id: authorizedOrder.payments[0].id,
            transactionId,
            amount,
            state: 'Settled',
          }),
        ]);
      },
    );
  });
});

function sendWebhook(transactionId: string) {
  return fetch(
    `http://localhost:${serverPort}/payments/mollie/${E2E_DEFAULT_CHANNEL_TOKEN}/1`,
    {
      method: 'post',
      body: JSON.stringify({ id: transactionId }),
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

function mockPaymentStatus(
  orderCode: string,
  transactionId: string,
  amount: string,
  status: OrderStatus,
  times = 1,
) {
  return nock('https://api.mollie.com/')
    .get(`/v2/payments/${transactionId}`)
    .times(times)
    .reply(200, {
      ...mollieMockData.molliePaymentResponse,
      id: transactionId,
      amount: { value: amount, currency: 'EUR' },
      description: orderCode,
      status,
    });
}

const cancelOrderDocument = gql`
    mutation CancelOrder($input: CancelOrderInput!) {
        cancelOrder(input: $input) {
            ... on Order {
                id
                state
                orderPlacedAt
                payments {
                    transactionId
                }
            }
            ... on ErrorResult {
                errorCode
                message
            }
        }
    }
`;
