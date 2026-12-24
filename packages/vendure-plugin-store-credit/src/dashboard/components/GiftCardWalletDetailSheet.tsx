import { PanelLeftOpen } from 'lucide-react';
import { Button } from '@/vdb/components/ui/button.js';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/vdb/components/ui/sheet.js';
import { Wallet } from '../../api/generated/graphql';
import WalletCard from './WalletCard';

export function GiftCardWalletDetailSheet({
  wallet,
}: {
  wallet: Pick<
    Wallet,
    'id' | 'name' | 'balance' | 'currencyCode' | 'createdForOrder' | 'note'
  >;
}) {
  const walletName = wallet.name || 'Gift card';
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="flex items-center gap-2"
          />
        }
      >
        {walletName} #{wallet.id}
        <PanelLeftOpen className="h-4 w-4" />
      </SheetTrigger>
      <SheetContent className="min-w-[90vw] lg:min-w-200">
        <SheetHeader>
          <SheetTitle>
            {walletName} #{wallet.id}
          </SheetTitle>
          <SheetDescription>
            {wallet.createdForOrder
              ? `Created for order ${wallet.createdForOrder}`
              : 'No order reference'}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 overflow-y-auto px-4 pb-4">
          {wallet.note && (
            <div className="text-sm">
              <h3 className="font-semibold">Internal note</h3>
              <p className="whitespace-pre-wrap break-words">{wallet.note}</p>
            </div>
          )}
          <WalletCard key={wallet.id} wallet={wallet} isCollapsed />
        </div>
      </SheetContent>
    </Sheet>
  );
}
