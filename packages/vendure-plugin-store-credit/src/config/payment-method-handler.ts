import {
  CreatePaymentResult,
  ID,
  LanguageCode,
  PaymentMethodHandler,
  SettlePaymentResult,
  UserInputError,
} from '@vendure/core';
import { asError } from 'catch-unknown';
import { WalletService } from '../services/wallet.service';

let walletService: WalletService;

export const storeCreditPaymentHandler = new PaymentMethodHandler({
  code: 'store-credit-payment-provider',
  description: [
    {
      languageCode: LanguageCode.en,
      value: 'Store Credit Payment Provider',
    },
  ],
  args: {},
  init: (injector) => {
    walletService = injector.get(WalletService);
  },
  createPayment: async (
    ctx,
    order,
    amount,
    _args,
    metadata,
  ): Promise<CreatePaymentResult> => {
    if (!metadata.walletId && !metadata.giftCardCode) {
      throw new Error(
        'Wallet ID or Gift Card Code is required as input metadata',
      );
    }
    const paymentAmount =
      metadata.amount === undefined
        ? amount
        : typeof metadata.amount === 'string' ||
            typeof metadata.amount === 'number'
          ? Number(metadata.amount)
          : NaN;
    if (!Number.isInteger(paymentAmount) || paymentAmount <= 0) {
      throw new UserInputError('Payment amount must be a positive integer');
    }
    if (paymentAmount > amount) {
      throw new UserInputError(
        `You can not pay more than the order total of ${amount}`,
      );
    }
    const { giftCardCode, ...paymentMetadata } = metadata;
    try {
      const walletId = await walletService.payWithStoreCredit(
        ctx,
        order,
        paymentAmount,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        metadata,
      );
      return {
        amount: paymentAmount,
        state: 'Settled',
        metadata: giftCardCode
          ? { walletId }
          : { ...paymentMetadata, walletId },
      };
    } catch (err) {
      return {
        amount: paymentAmount,
        state: 'Declined' as const,
        errorMessage: asError(err).message,
        metadata: giftCardCode ? {} : paymentMetadata,
      };
    }
  },
  settlePayment: (): SettlePaymentResult => {
    // Create payment already settles the payment, so we don't need to do anything here
    return { success: true };
  },
  createRefund: async (ctx, input, amount, order, payment) => {
    try {
      const adjustment = await walletService.refundToStoreCredit(ctx, {
        order,
        payment,
        amount,
        walletId: payment.metadata.walletId as ID,
        shouldCreateRefundEntity: false, // Vendure does this because we are in a payment method handler
        reason: input.reason,
      });
      return {
        state: 'Settled',
        reason: input.reason,
        transactionId: String(adjustment.id),
      };
    } catch (err) {
      return {
        state: 'Failed',
        errorMessage: asError(err).message,
        metadata: {
          errorMessage: asError(err).message,
        },
      };
    }
  },
});
