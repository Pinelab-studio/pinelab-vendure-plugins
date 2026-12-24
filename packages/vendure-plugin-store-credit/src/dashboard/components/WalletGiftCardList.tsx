import {
  ActionBarItem,
  Button,
  DashboardRouteDefinition,
  ListPage,
  useLocalFormat,
} from '@vendure/dashboard';
import { Plus } from 'lucide-react';
import { graphql } from '@/vdb/graphql/graphql';
import { CreateGiftCardDialog } from './CreateGiftCardDialog';
import { GiftCardWalletDetailSheet } from './GiftCardWalletDetailSheet';

export const getWalletList = graphql(`
  query GetWallets($options: WalletListOptions) {
    giftCardWallets(options: $options) {
      items {
        id
        createdAt
        updatedAt
        name
        createdForOrder
        note
        balance
        currencyCode
      }
      totalItems
    }
  }
`);

const WalletListInner = ({ route }: { route: any }) => {
  const { formatCurrency } = useLocalFormat();

  return (
    <ListPage
      pageId="wallet-list"
      title="Gift Card Wallets"
      listQuery={getWalletList}
      route={route}
      onSearchTermChange={(searchTerm) => {
        const term = searchTerm.trim();
        return term
          ? {
              _or: [
                { name: { contains: term } },
                { createdForOrder: { contains: term } },
              ],
            }
          : {};
      }}
      customizeColumns={{
        name: {
          header: 'Gift Card Wallet',
          meta: {
            dependencies: [
              'id',
              'createdForOrder',
              'note',
              'balance',
              'currencyCode',
            ],
          },
          cell: ({ row }) => (
            <GiftCardWalletDetailSheet wallet={row.original} />
          ),
        },
        createdForOrder: { header: 'Created for order (code)' },
        note: { meta: { disabled: true } },
        balance: {
          meta: { dependencies: ['currencyCode'] },
          cell: ({ row }) => {
            const { balance, currencyCode } = row.original;
            return (
              <span className={balance <= 0 ? 'text-destructive' : undefined}>
                {formatCurrency(balance, currencyCode)}
              </span>
            );
          },
        },
      }}
    >
      <ActionBarItem itemId="create-gift-card">
        <CreateGiftCardDialog>
          <Button type="button">
            <Plus className="size-4" />
            Create Gift Card
          </Button>
        </CreateGiftCardDialog>
      </ActionBarItem>
    </ListPage>
  );
};

export const giftCardWalletList: DashboardRouteDefinition = {
  navMenuItem: {
    sectionId: 'marketing',
    id: 'gift-card-wallets',
    url: '/gift-card-wallets',
    title: 'Gift Cards',
  },
  path: '/gift-card-wallets',
  loader: () => ({
    breadcrumb: 'Gift Cards',
  }),
  component: (route) => <WalletListInner route={route} />,
};
