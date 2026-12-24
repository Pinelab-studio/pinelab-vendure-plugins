import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { summate } from '@vendure/common/lib/shared-utils';
import { unique } from '@vendure/common/lib/unique';
import {
  assertFound,
  ChannelService,
  EventBus,
  ID,
  Injector,
  InternalServerError,
  idsAreEqual,
  ListQueryBuilder,
  ListQueryOptions,
  Logger,
  Order,
  OrderLine,
  OrderPlacedEvent,
  OrderService,
  PaginatedList,
  Payment,
  PaymentMetadata,
  Refund,
  RefundEvent,
  RelationPaths,
  RequestContext,
  TransactionalConnection,
  User,
  UserInputError,
  UserService,
} from '@vendure/core';
import { QueryFailedError } from 'typeorm';
import { CreateWalletInput } from '../api/generated/graphql';
import { loggerCtx, STORE_CREDIT_PLUGIN_OPTIONS } from '../constants';
import { Wallet } from '../entities/wallet.entity';
import { WalletAdjustment } from '../entities/wallet-adjustment.entity';
import { GiftCardsCreatedEvent } from '../events/gift-cards-created.event';
import { StoreCreditPluginOptions } from '../types';

@Injectable()
export class WalletService implements OnApplicationBootstrap {
  private readonly relations = [
    'channels',
    'customer',
    'adjustments.mutatedBy',
  ];
  constructor(
    private readonly connection: TransactionalConnection,
    private readonly channelService: ChannelService,
    private readonly listQueryBuilder: ListQueryBuilder,
    private readonly userService: UserService,
    private readonly eventBus: EventBus,
    private readonly moduleRef: ModuleRef,
    private readonly orderService: OrderService,
    @Optional()
    @Inject(STORE_CREDIT_PLUGIN_OPTIONS)
    private options?: StoreCreditPluginOptions,
  ) {}

  onApplicationBootstrap() {
    this.eventBus.ofType(OrderPlacedEvent).subscribe((payload) => {
      this.createGiftCardsForOrder(payload.ctx, payload.order).catch(() => {
        Logger.error(
          `Error creating gift card wallets for order ${payload.order.code} in channel ${payload.ctx.channelId}`,
          loggerCtx,
        );
      });
    });
  }

  /**
   * Creates all gift card wallets for all eligible order lines and emits
   * one event per order containing all created gift card wallets.
   */
  async createGiftCardsForOrder(ctx: RequestContext, order: Order) {
    const createdWallets: Wallet[] = [];
    for (const line of order.lines) {
      try {
        const wallets = await this.createGiftCardForOrderLine(ctx, order, line);
        createdWallets.push(...wallets);
      } catch {
        Logger.error(
          `Error creating gift card wallet for order line ${line.id} in order ${order.code} in channel ${ctx.channelId}`,
          loggerCtx,
        );
      }
    }
    if (createdWallets.length > 0) {
      await this.eventBus.publish(
        new GiftCardsCreatedEvent(ctx, createdWallets, order),
      );
    }
  }

  /**
   * Called for each order line of a placed order. If the configured
   * `createGiftCardWallet` strategy returns a result for the given line, a gift
   * card wallet is created per quantity of the line. The wallet `code` is made
   * unique by adding a random suffix when a code already exists in the DB.
   */
  async createGiftCardForOrderLine(
    ctx: RequestContext,
    order: Order,
    line: OrderLine,
  ): Promise<Wallet[]> {
    const createdWallets: Wallet[] = [];

    for (let i = 0; i < line.quantity; i++) {
      try {
        const result = await this.options?.createGiftCardWallet?.(
          ctx,
          new Injector(this.moduleRef),
          order,
          line,
        );
        if (!result) {
          continue;
        }

        const { price, cardCode } = result;
        const fundedWallet = await this.connection.withTransaction(
          ctx,
          async (transactionCtx) => {
            const code = await this.getUniqueCode(transactionCtx, cardCode);
            const wallet = await this.create(
              transactionCtx,
              { name: 'Gift card', createdForOrder: order.code },
              code,
            );
            const [walletWithBalance] = await this.adjustBalanceForWallet(
              transactionCtx,
              price,
              wallet.id,
              `Initial gift card balance for order ${order.code}`,
            );
            walletWithBalance.code = code;
            return walletWithBalance;
          },
        );
        createdWallets.push(fundedWallet);

        await this.orderService.addNoteToOrder(ctx, {
          id: order.id,
          note: `Gift card wallet #${fundedWallet.id} created with balance ${
            price / 100
          } for product with id ${line.productVariant?.productId}`,
          isPublic: false,
        });
      } catch {
        Logger.error(
          `Error issuing or recording gift card ${i + 1} for order line ${line.id} in order ${order.code} in channel ${ctx.channelId}`,
          loggerCtx,
        );
      }
    }

    return createdWallets;
  }

  /**
   * Returns a wallet code that does not yet exist in the database.
   * If `baseCode` is already taken, `-XXXX` is appended where `XXXX` is a
   * random 4-character alphanumeric suffix.
   */
  async getUniqueCode(ctx: RequestContext, baseCode: string): Promise<string> {
    let candidate = baseCode;
    while (await this.codeExists(ctx, candidate)) {
      candidate = `${baseCode}-${this.generateRandomSuffix(4)}`;
    }
    return candidate;
  }

  private hashCode(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }

  private codeExists(ctx: RequestContext, code: string): Promise<boolean> {
    return this.connection
      .getRepository(ctx, Wallet)
      .existsBy([{ hashedCode: this.hashCode(code) }, { legacyCode: code }]);
  }

  private generateRandomSuffix(length: number): string {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const bytes = randomBytes(length);
    let suffix = '';
    for (const byte of bytes) {
      suffix += characters[byte % characters.length];
    }
    return suffix;
  }

  findAll(
    ctx: RequestContext,
    customerId: ID,
    options?: ListQueryOptions<Wallet>,
    relations: RelationPaths<Wallet> = [],
  ): Promise<PaginatedList<Wallet>> {
    return this.listQueryBuilder
      .build(Wallet, options, {
        relations: relations ?? this.relations,
        channelId: ctx.channelId,
        ctx,
        where: { customer: { id: customerId } },
      })
      .getManyAndCount()
      .then(([items, totalItems]) => {
        return {
          items,
          totalItems,
        };
      });
  }

  findAdjustmentsForWallet(
    ctx: RequestContext,
    walletId: ID,
    options?: ListQueryOptions<WalletAdjustment>,
    relations: RelationPaths<WalletAdjustment> = [],
  ): Promise<PaginatedList<WalletAdjustment>> {
    return this.listQueryBuilder
      .build(WalletAdjustment, options, {
        relations: relations ?? ['mutatedBy'],
        ctx,
        where: { wallet: { id: walletId } },
      })
      .getManyAndCount()
      .then(([items, totalItems]) => {
        return {
          items,
          totalItems,
        };
      });
  }

  async create(
    ctx: RequestContext,
    input: CreateWalletInput,
    code?: string,
  ): Promise<Wallet> {
    if (!input.customerId && !code) {
      throw new UserInputError(
        'Either a customerId or a code must be provided to create a wallet',
      );
    }
    if (code) {
      if (input.createdForOrder?.includes(code) || input.note?.includes(code)) {
        throw new UserInputError(
          'The order reference and note must not contain the gift card code',
        );
      }
      if (await this.codeExists(ctx, code)) {
        throw new UserInputError('Gift card code already exists');
      }
    }
    const wallet = new Wallet({
      name: this.giftCardName(input.name, code),
      customer: { id: input.customerId },
      balance: 0,
      hashedCode: code ? this.hashCode(code) : undefined,
      createdForOrder: input.createdForOrder ?? undefined,
      note: input.note ?? undefined,
      currencyCode: ctx.channel.defaultCurrencyCode,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      metadata: input.metadata ?? undefined,
    });
    const savedWallet = await this.saveNewWallet(ctx, wallet, input.customerId);
    const defaultChannel = await this.channelService.getDefaultChannel();
    await this.channelService.assignToChannels(
      ctx,
      Wallet,
      savedWallet.id,
      unique([defaultChannel.id, ctx.channel.id]),
    );
    const foundWallet = await this.findOne(ctx, savedWallet.id);
    if (!foundWallet) {
      throw new InternalServerError('Wallet was not found after creation');
    }
    foundWallet.code = code || undefined;
    return foundWallet;
  }

  private giftCardName(name: string, code?: string | null): string {
    return code && name.includes(code)
      ? 'Gift card'.replaceAll(code, '')
      : name;
  }

  private async saveNewWallet(
    ctx: RequestContext,
    wallet: Wallet,
    customerId?: ID | null,
  ): Promise<Wallet> {
    try {
      return await this.connection.getRepository(ctx, Wallet).save(wallet);
    } catch (error) {
      if (wallet.hashedCode) {
        throw new UserInputError('Could not create gift card wallet');
      }
      if (
        error instanceof QueryFailedError &&
        error.message.includes('UNIQUE constraint failed')
      ) {
        throw new UserInputError(
          `Wallet with name '${wallet.name}' already exists for customer ${customerId}`,
        );
      }
      throw error;
    }
  }

  async adjustBalanceForWallet(
    ctx: RequestContext,
    amount: number,
    walletId: ID,
    description: string,
  ): Promise<[Wallet, WalletAdjustment]> {
    let user: User | undefined;
    if (ctx.activeUserId) {
      user = await this.userService.getUserById(ctx, ctx.activeUserId);
    }
    const walletRepo = this.connection.getRepository(ctx, Wallet);
    const adjustmentRepo = this.connection.getRepository(ctx, WalletAdjustment);

    const wallet = await walletRepo.findOneOrFail({
      where: { id: walletId },
      relations: ['channels', 'customer'],
    });

    if (
      ctx.apiType === 'shop' &&
      wallet.customer?.user?.id &&
      !idsAreEqual(wallet.customer?.user?.id, user?.id)
    ) {
      throw new UserInputError(
        `Wallet with id ${walletId} is not assigned to the current user`,
      );
    }

    const isAllowedInChannel = wallet.channels.some((channel) =>
      idsAreEqual(channel.id, ctx.channelId),
    );
    if (!isAllowedInChannel) {
      throw new UserInputError(
        `Wallet with id ${walletId} is not assigned to the current channel`,
      );
    }
    // Atomic balance update: the WHERE clause ensures we never end up with a
    // negative balance even under concurrent debits. If the condition does not
    // match we throw an "insufficient balance" error.
    const res = await walletRepo
      .createQueryBuilder()
      .update(Wallet)
      .set({ balance: () => `balance + :amount` })
      .where('id = :id AND balance + :amount >= 0', { id: walletId, amount })
      .execute();

    if ((res.affected ?? 0) === 0) {
      throw new UserInputError(
        `Insufficient balance. Wallet has ${
          wallet.balance
        }, cannot debit ${-amount}`,
      );
    } else if ((res.affected ?? 0) > 1) {
      // This should never happen since id is unique, but we check just in case
      throw new InternalServerError(
        `Unexpected error adjusting wallet balance: ${res.affected} wallets were updated`,
      );
    }

    const adjustment = await adjustmentRepo.save(
      adjustmentRepo.create({
        wallet: { id: walletId } as Wallet,
        amount,
        description,
        mutatedBy: user,
      }),
    );
    const updatedWallet = await assertFound(this.findOne(ctx, walletId));
    return [updatedWallet, adjustment];
  }

  /**
   * Refund a given payment to the store credit wallet.
   *
   * If `shouldCreateRefundEntity=true` a new refund will be created for the given payment.
   * This is needed when we do a refund of a 'real' payment to a store credit wallet.
   *
   * `shouldCreateRefundEntity=false` when this is called from the payment method handler.
   * In that case Vendure will automatically create a refund for the given payment.
   */
  async refundToStoreCredit(
    ctx: RequestContext,
    input: {
      order: Order;
      payment: Payment;
      amount: number;
      walletId?: ID;
      shouldCreateRefundEntity: boolean;
      reason?: string;
    },
  ): Promise<WalletAdjustment> {
    const {
      order,
      payment,
      amount,
      walletId,
      shouldCreateRefundEntity,
      reason: inputReason,
    } = input;
    const reason = inputReason ?? 'No reason provided';
    if (!walletId) {
      throw new UserInputError(
        'Wallet ID is required to refund to store credit.',
      );
    }
    const wallet = await this.findOne(ctx, walletId);
    if (!wallet) {
      throw new UserInputError(
        `Wallet with id ${walletId} not found. Can not refund payment to this wallet.`,
      );
    }
    if (String(wallet.currencyCode) !== String(order.currencyCode)) {
      throw new UserInputError(
        `Wallet currency '${wallet.currencyCode}' does not match order currency '${order.currencyCode}'. Can not refund payment to this wallet.`,
      );
    }
    const [, adjustment] = await this.adjustBalanceForWallet(
      ctx,
      amount,
      walletId,
      `Refund for order ${order.code}: ${reason}`,
    );
    if (shouldCreateRefundEntity) {
      // This means we should create a refund entity, because this was called outside of a payment method handler.
      await this.createRefund(
        ctx,
        amount,
        reason,
        order,
        payment,
        adjustment,
        wallet,
      );
    }
    return adjustment;
  }

  async payWithStoreCredit(
    ctx: RequestContext,
    order: Order,
    amount: number,
    metadata: PaymentMetadata,
  ): Promise<ID> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new UserInputError('Payment amount must be a positive integer');
    }
    if (metadata.walletId && metadata.giftCardCode) {
      throw new UserInputError(
        'Provide either a wallet ID or a gift card code, not both',
      );
    }
    let walletId: ID;
    if (metadata.walletId) {
      walletId = metadata.walletId as ID;
      if (
        ctx.apiType === 'shop' &&
        !(await this.findOwnedWallet(ctx, walletId))
      ) {
        throw new UserInputError('Wallet is not available for payment');
      }
    } else if (typeof metadata.giftCardCode === 'string') {
      const wallet = await this.findByCode(ctx, metadata.giftCardCode);
      if (!wallet) {
        throw new UserInputError('No wallet found for gift card code');
      }
      walletId = wallet.id;
    } else {
      throw new UserInputError('Wallet ID or Gift Card Code is required');
    }
    await this.adjustBalanceForWallet(
      ctx,
      -amount,
      walletId,
      `Paid for order ${order.code}`,
    );
    return walletId;
  }

  async findOne(
    ctx: RequestContext,
    walletId: ID,
    relations?: RelationPaths<Wallet>,
  ): Promise<Wallet | undefined> {
    const effectiveRelations = relations ?? this.relations.slice();
    const wallet = await this.connection.findOneInChannel(
      ctx,
      Wallet,
      walletId,
      ctx.channelId,
      {
        relations: unique(effectiveRelations),
      },
    );
    return wallet;
  }

  private async findOwnedWallet(
    ctx: RequestContext,
    walletId: ID,
  ): Promise<Wallet | undefined> {
    if (!ctx.activeUserId) {
      return undefined;
    }
    return this.connection.findOneInChannel(
      ctx,
      Wallet,
      walletId,
      ctx.channelId,
      { where: { customer: { user: { id: ctx.activeUserId } } } },
    );
  }

  async findByCode(
    ctx: RequestContext,
    code: string,
    relations?: RelationPaths<Wallet>,
  ): Promise<Wallet | null> {
    const repo = this.connection.getRepository(ctx, Wallet);
    const options = { relations: unique(relations ?? this.relations) };
    const channels = { id: ctx.channelId };
    return (
      (await repo.findOne({
        ...options,
        where: { hashedCode: this.hashCode(code), channels },
      })) ??
      (await repo.findOne({
        ...options,
        where: { legacyCode: code, channels },
      }))
    );
  }

  /**
   * This is based on Vendure's RefundService.createRefund, with some minor adjustments.
   *
   * This logic is needed because we need to manually create a refund entity with our custom
   * `refundToStoreCredit` mutation, because that works outside of a payment method handler.
   */
  private async createRefund(
    ctx: RequestContext,
    amount: number,
    reason: string,
    order: Order,
    payment: Payment,
    adjustment: WalletAdjustment,
    wallet: Wallet,
  ): Promise<Refund[]> {
    const orderWithRefunds = await this.connection.getEntityOrThrow(
      ctx,
      Order,
      order.id,
      {
        relations: ['payments', 'payments.refunds'],
      },
    );
    const paymentToRefund = orderWithRefunds.payments.find((p) =>
      idsAreEqual(p.id, payment.id),
    );
    if (!paymentToRefund) {
      throw new InternalServerError('Could not find a Payment to refund');
    }
    const refundableAmount =
      paymentToRefund.amount - this.getPaymentRefundTotal(paymentToRefund);
    if (refundableAmount < amount) {
      throw new UserInputError(
        `Refund amount ${amount} is greater than payment amount ${refundableAmount}.`,
      );
    }
    const refundsCreated: Refund[] = [];
    const refundablePayments = orderWithRefunds.payments.filter((p) => {
      return this.getPaymentRefundTotal(p) < p.amount;
    });
    const refundedPaymentIds: ID[] = [];
    const total = amount;
    const refundMax =
      orderWithRefunds.payments
        ?.map((p) => p.amount - this.getPaymentRefundTotal(p))
        .reduce((sum, amount) => sum + amount, 0) ?? 0;
    let refundOutstanding = Math.min(total, refundMax);
    // Create refunds for multiple payments if needed
    do {
      const paymentToRefund =
        (refundedPaymentIds.length === 0 &&
          refundablePayments.find((p) => idsAreEqual(p.id, payment.id))) ||
        refundablePayments.find((p) => !refundedPaymentIds.includes(p.id));
      if (!paymentToRefund) {
        throw new InternalServerError('Could not find a Payment to refund');
      }
      const amountNotRefunded =
        paymentToRefund.amount - this.getPaymentRefundTotal(paymentToRefund);
      const constrainedTotal = Math.min(amountNotRefunded, refundOutstanding);
      let refund = new Refund({
        payment: paymentToRefund,
        total: constrainedTotal,
        reason,
        method: payment.method,
        state: 'Settled',
        metadata: {
          walletId: String(wallet.id),
          walletAdjustmentId: String(adjustment.id),
        } as Refund['metadata'],
        shipping: 0,
        items: 0,
        adjustment: 0,
        transactionId: `Refunded to wallet '${wallet.name}' (${wallet.id})`,
      });
      refund = await this.connection.getRepository(ctx, Refund).save(refund);
      refundsCreated.push(refund);
      refundedPaymentIds.push(paymentToRefund.id);
      refundOutstanding = total - summate(refundsCreated, 'total');
    } while (0 < refundOutstanding);
    await this.orderService
      .addNoteToOrder(ctx, {
        id: order.id,
        note: `Refunded ${amount} for order ${order.code}: ${reason}`,
        isPublic: false,
      })
      .catch((err) => {
        Logger.error(
          `Error adding note to order ${order.id}: ${err}`,
          loggerCtx,
        );
      });
    for (const refund of refundsCreated) {
      await this.eventBus.publish(
        new RefundEvent(ctx, order, refund, 'created'),
      );
    }
    return refundsCreated;
  }

  private getPaymentRefundTotal(payment: Payment): number {
    const nonFailedRefunds =
      payment.refunds?.filter((refund) => refund.state !== 'Failed') ?? [];
    return summate(nonFailedRefunds, 'total');
  }

  getGiftCardWallets(
    ctx: RequestContext,
    options?: ListQueryOptions<Wallet>,
    relations: RelationPaths<Wallet> = [],
  ): Promise<PaginatedList<Wallet>> {
    const query = this.listQueryBuilder.build(Wallet, options, {
      ctx,
      channelId: ctx.channelId,
      relations,
    });
    const alias = query.alias;
    return query
      .andWhere(
        `(${alias}.hashedCode IS NOT NULL OR ${alias}.legacyCode IS NOT NULL)`,
      )
      .getManyAndCount()
      .then(([items, totalItems]) => {
        for (const wallet of items) {
          wallet.name = this.giftCardName(wallet.name, wallet.legacyCode);
        }
        return { items, totalItems };
      });
  }
}
