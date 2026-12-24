import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  api,
  Button,
  FormFieldWrapper,
  graphql,
  handleNestedFormSubmit,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
  Textarea,
  useChannel,
  useLocalFormat,
} from '@vendure/dashboard';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

const CREATE_GIFT_CARD = graphql(`
  mutation CreateGiftCard($input: CreateWalletInput!) {
    createWallet(input: $input) {
      id
      code
    }
  }
`);

const SET_INITIAL_GIFT_CARD_BALANCE = graphql(`
  mutation SetInitialGiftCardBalance($input: AdjustBalanceForWalletInput!) {
    adjustBalanceForWallet(input: $input) {
      id
    }
  }
`);

interface CreateGiftCardFormInputs {
  name: string;
  code: string;
  amount: string;
  createdForOrder: string;
  note: string;
}

export const CreateGiftCardDialog = ({
  children,
}: {
  children: React.ReactElement;
}) => {
  const [open, setOpen] = React.useState(false);
  const [issuedCard, setIssuedCard] = React.useState<{
    id: string;
    code: string;
    funded: boolean;
  }>();
  const { activeChannel } = useChannel();
  const { toMinorUnits } = useLocalFormat();
  const queryClient = useQueryClient();
  const form = useForm<CreateGiftCardFormInputs>({
    defaultValues: {
      name: '',
      code: '',
      amount: '',
      createdForOrder: '',
      note: '',
    },
  });
  const { control, register, reset } = form;

  const {
    mutate,
    isPending,
    reset: resetMutation,
  } = useMutation({
    gcTime: 0,
    mutationFn: async ({
      name,
      code,
      amount,
      createdForOrder,
      note,
    }: CreateGiftCardFormInputs) => {
      const { createWallet } = await api.mutate(CREATE_GIFT_CARD, {
        input: {
          code: code.trim(),
          name: name.trim() || 'Gift card',
          createdForOrder: createdForOrder.trim() || undefined,
          note: note.trim() || undefined,
        },
      });

      let funded = true;
      try {
        await api.mutate(SET_INITIAL_GIFT_CARD_BALANCE, {
          input: {
            walletId: createWallet.id,
            amount: toMinorUnits(Number(amount)),
            description: 'Initial balance',
          },
        });
      } catch {
        funded = false;
      }
      setIssuedCard({
        id: createWallet.id,
        code: createWallet.code ?? code.trim(),
        funded,
      });
      reset();
      void queryClient.invalidateQueries();
    },
    onError: (err) => toast.error(err.message),
  });

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Gift card code copied');
    } catch {
      toast.error('Could not copy the gift card code. Copy it manually.');
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isPending) return;
        setOpen(nextOpen);
        if (!nextOpen) {
          setIssuedCard(undefined);
          reset();
          resetMutation();
        }
      }}
    >
      <AlertDialogTrigger render={children} />
      <AlertDialogContent>
        {issuedCard ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Gift card wallet #{issuedCard.id} created
              </AlertDialogTitle>
              <AlertDialogDescription>
                Copy this code now. It cannot be recovered after you close this
                popup.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {!issuedCard.funded && (
              <p role="alert" className="text-destructive text-sm">
                The initial balance could not be set. Adjust the wallet balance
                before delivering the code.
              </p>
            )}
            <code className="break-all rounded bg-muted p-3">
              {issuedCard.code}
            </code>
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Done</AlertDialogCancel>
              <Button
                type="button"
                onClick={() => void copyCode(issuedCard.code)}
              >
                Copy code
              </Button>
            </AlertDialogFooter>
          </>
        ) : (
          <form onSubmit={handleNestedFormSubmit(form, (data) => mutate(data))}>
            <AlertDialogHeader>
              <AlertDialogTitle>Create Gift Card</AlertDialogTitle>
              <AlertDialogDescription>
                Create a gift card with an initial balance. Gift card codes must
                be unique and hard to guess!
              </AlertDialogDescription>
            </AlertDialogHeader>

            <div className="grid gap-4 py-4">
              <FormFieldWrapper
                control={control}
                label="Name (optional)"
                name="name"
                render={({ field }) => <Input {...field} />}
              />
              <FormFieldWrapper
                control={control}
                label="Gift Card Code"
                name="code"
                render={() => (
                  <Input
                    placeholder="GIFT-CARD-CODE"
                    {...register('code', {
                      required: 'Code is required',
                      validate: (value) =>
                        value.trim().length > 0 || 'Code is required',
                    })}
                  />
                )}
              />
              <FormFieldWrapper
                control={control}
                label="Initial Balance"
                name="amount"
                rules={{
                  required: 'Initial balance is required',
                  validate: (value) =>
                    Number(value) > 0 ||
                    'Initial balance must be greater than zero',
                }}
                render={({ field }) => (
                  <InputGroup>
                    <InputGroupInput
                      {...field}
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="0.00"
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>
                        {activeChannel?.defaultCurrencyCode}
                      </InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                )}
              />
              <FormFieldWrapper
                control={control}
                label="Created for order (code)"
                name="createdForOrder"
                render={({ field }) => <Input {...field} />}
              />
              <FormFieldWrapper
                control={control}
                label="Note (optional)"
                name="note"
                render={({ field }) => <Textarea {...field} />}
              />
            </div>

            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={isPending}>
                Cancel
              </AlertDialogCancel>
              <Button type="submit" disabled={isPending}>
                Create Gift Card
              </Button>
            </AlertDialogFooter>
          </form>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
};
