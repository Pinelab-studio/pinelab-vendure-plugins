import {
  Channel,
  ChannelAware,
  Customer,
  DeepPartial,
  Money,
  VendureEntity,
} from '@vendure/core';
import {
  Check,
  Column,
  Entity,
  Index,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToMany,
  RelationId,
} from 'typeorm';
import { WalletAdjustment } from './wallet-adjustment.entity';

@Entity()
@Index(['createdAt'])
@Check(`"balance" >= 0`)
export class Wallet extends VendureEntity implements ChannelAware {
  constructor(input?: DeepPartial<Wallet>) {
    super(input);
  }

  @ManyToMany(() => Channel)
  @JoinTable()
  channels!: Channel[];

  @Column()
  name!: string;

  @Index({ unique: true })
  @Column({ name: 'code', type: 'varchar', nullable: true })
  legacyCode?: string | null;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true })
  hashedCode?: string;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  createdForOrder?: string;

  @Column({ type: 'text', nullable: true })
  note?: string;

  private issuedCode?: string;

  /**
   * Code is only available on creation of giftcards. After that, only hashedCode is available
   */
  get code(): string | undefined {
    return this.issuedCode ?? this.legacyCode ?? undefined;
  }

  set code(code: string | undefined) {
    this.issuedCode = code;
  }

  @Column()
  currencyCode!: string;

  @ManyToOne(() => Customer, { onDelete: 'CASCADE', nullable: true })
  @Index()
  customer?: Customer;

  @RelationId((wallet: Wallet) => wallet.customer)
  customerId?: string;

  @Money()
  balance!: number;

  @Column({ type: 'json', nullable: true })
  metadata?: Record<string, unknown>;

  @OneToMany(
    () => WalletAdjustment,
    (e) => e.wallet,
  )
  adjustments!: WalletAdjustment[];
}
