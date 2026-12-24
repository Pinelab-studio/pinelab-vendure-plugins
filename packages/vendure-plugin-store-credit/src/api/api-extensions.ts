import gql from 'graphql-tag';

export const commonApiExtension = gql`
  type WalletAdjustment implements Node {
    id: ID!
    createdAt: DateTime!
    updatedAt: DateTime!
    amount: Money!
    description: String!
  }

  type Wallet implements Node {
    id: ID!
    code: String
    name: String!
    createdAt: DateTime!
    updatedAt: DateTime!
    currencyCode: CurrencyCode!
    balance: Money!
    metadata: JSON
    adjustments(options: WalletAdjustmentListOptions): WalletAdjustmentList!
  }

  type WalletList implements PaginatedList {
    items: [Wallet!]!
    totalItems: Int!
  }

  input WalletListFilter {
    name: StringOperators
  }

  input WalletAdjustmentListFilter {
    description: StringOperators
  }

  input WalletListOptions {
    skip: Int
    take: Int
    filter: WalletListFilter
    filterOperator: LogicalOperator
    sort: JSON
  }

  input WalletAdjustmentListOptions {
    skip: Int
    take: Int
    filter: WalletAdjustmentListFilter
    filterOperator: LogicalOperator
    sort: JSON
  }

  type WalletAdjustmentList implements PaginatedList {
    items: [WalletAdjustment!]!
    totalItems: Int!
  }

  extend type Customer {
    wallets(options: WalletListOptions): WalletList!
  }

  extend type Query {
    walletByCode(code: String!): Wallet
  }
`;

export const adminApiExtensions = gql`
  ${commonApiExtension}

  extend type WalletAdjustment {
    mutatedBy: User
  }

  extend type Wallet {
    createdForOrder: String
    note: String
  }

  extend input WalletListFilter {
    createdForOrder: StringOperators
    _or: [WalletListFilter!]
  }

  input CreateWalletInput {
    customerId: ID
    name: String!
    code: String
    metadata: JSON
    createdForOrder: String
    note: String
  }

  input AdjustBalanceForWalletInput {
    amount: Money!
    walletId: ID!
    description: String!
  }

  input StoreCreditRefundInput {
    paymentId: ID!
    amount: Money!
    reason: String!
    walletId: ID!
  }

  extend type Mutation {
    createWallet(input: CreateWalletInput!): Wallet!
    adjustBalanceForWallet(input: AdjustBalanceForWalletInput!): Wallet!
    refundPaymentToStoreCredit(
      input: StoreCreditRefundInput!
    ): WalletAdjustment!
  }

  extend type Query {
    wallet(id: ID!): Wallet!
    giftCardWallets(options: WalletListOptions): WalletList!
  }
`;

/**
 * These are just to 'fool' the codegen, so that we can statically generate types
 */
export const scalars = gql`
  scalar DateTime
  scalar Money
  scalar CurrencyCode
  scalar JSON
  scalar LogicalOperator
  scalar StringOperators
  scalar LanguageCode
  scalar Node
  scalar PaginatedList
  scalar User
  scalar Refund
`;
export type PaginatedList = unknown;
