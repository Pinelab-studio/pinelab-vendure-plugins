import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  Allow,
  Ctx,
  PaymentService,
  Permission,
  RelationPaths,
  Relations,
  RequestContext,
  Transaction,
} from '@vendure/core';
import { Wallet } from '../entities/wallet.entity';
import { WalletService } from '../services/wallet.service';
import {
  MutationAdjustBalanceForWalletArgs,
  MutationCreateWalletArgs,
  MutationRefundPaymentToStoreCreditArgs,
  QueryGiftCardWalletsArgs,
  QueryWalletArgs,
  WalletAdjustment,
} from './generated/graphql';

@Resolver()
export class AdminResolver {
  constructor(
    private walletService: WalletService,
    private paymentService: PaymentService,
  ) {}

  @Transaction()
  @Mutation()
  @Allow(Permission.UpdateCustomer)
  createWallet(
    @Ctx() ctx: RequestContext,
    @Args() args: MutationCreateWalletArgs,
  ): Promise<Wallet> {
    return this.walletService.create(
      ctx,
      args.input,
      args.input.code ?? undefined,
    );
  }

  @Transaction()
  @Mutation()
  @Allow(Permission.UpdateCustomer)
  async adjustBalanceForWallet(
    @Ctx() ctx: RequestContext,
    @Args() args: MutationAdjustBalanceForWalletArgs,
  ): Promise<Wallet> {
    const [wallet] = await this.walletService.adjustBalanceForWallet(
      ctx,
      args.input.amount,
      args.input.walletId,
      args.input.description,
    );
    return wallet;
  }

  @Transaction()
  @Mutation()
  @Allow(Permission.UpdateOrder)
  async refundPaymentToStoreCredit(
    @Ctx() ctx: RequestContext,
    @Args() args: MutationRefundPaymentToStoreCreditArgs,
  ): Promise<WalletAdjustment> {
    const payment = await this.paymentService.findOneOrThrow(
      ctx,
      args.input.paymentId,
      ['order'],
    );
    return this.walletService.refundToStoreCredit(ctx, {
      order: payment.order,
      payment: payment,
      amount: args.input.amount,
      walletId: args.input.walletId,
      shouldCreateRefundEntity: true,
      reason: args.input.reason,
    });
  }

  @Query()
  @Allow(Permission.ReadCustomer)
  wallet(
    @Ctx() ctx: RequestContext,
    @Args() args: QueryWalletArgs,
    @Relations({ entity: Wallet }) relations: RelationPaths<Wallet>,
  ) {
    return this.walletService.findOne(ctx, args.id, relations);
  }

  @Query()
  @Allow(Permission.ReadCustomer)
  giftCardWallets(
    @Ctx() ctx: RequestContext,
    @Args() args: QueryGiftCardWalletsArgs,
    @Relations({ entity: Wallet }) relations: RelationPaths<Wallet>,
  ) {
    return this.walletService.getGiftCardWallets(
      ctx,
      args.options ?? undefined,
      relations,
    );
  }
}
