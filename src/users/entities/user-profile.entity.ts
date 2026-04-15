import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToOne,
  JoinColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';

@Entity('user_profiles')
export class UserProfile {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', unique: true })
  userId: string;

  @OneToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'birth_year', type: 'int', nullable: true })
  birthYear: number | null;

  @Column({ nullable: true })
  married: boolean | null;

  @Column({ type: 'int', nullable: true })
  dependents: number | null;       // 부양가족 수

  @Column({ name: 'has_house', nullable: true })
  hasHouse: boolean | null;        // 주택 소유 여부

  @Column({ nullable: true })
  region: string | null;           // 거주 지역 (예: 서울, 경기)

  @Column({ name: 'homeless_months', type: 'int', nullable: true })
  homelessMonths: number | null;   // 무주택 기간 (개월)

  @Column({ name: 'savings_months', type: 'int', nullable: true })
  savingsMonths: number | null;    // 청약통장 가입 기간 (개월)

  @Column({ name: 'monthly_income', type: 'bigint', nullable: true })
  monthlyIncome: number | null;    // 월 소득 (원)

  @Column({ name: 'net_assets', type: 'bigint', nullable: true })
  netAssets: number | null;        // 순자산 (원)

  // Design Ref: §2 — preferred_* 컬럼 모두 nullable (마이그레이션 안전)
  @Column({ name: 'preferred_region', nullable: true })
  preferredRegion: string | null;

  @Column({ name: 'preferred_price_min', type: 'bigint', nullable: true })
  preferredPriceMin: number | null;

  @Column({ name: 'preferred_price_max', type: 'bigint', nullable: true })
  preferredPriceMax: number | null;

  @Column({ name: 'preferred_area_min', type: 'int', nullable: true })
  preferredAreaMin: number | null;

  @Column({ name: 'preferred_area_max', type: 'int', nullable: true })
  preferredAreaMax: number | null;

  // 특별공급 관련 필드
  @Column({ name: 'is_newly_married', nullable: true })
  isNewlyMarried: boolean | null;       // 혼인 7년 이내 여부

  @Column({ name: 'marriage_date', nullable: true })
  marriageDate: string | null;          // 혼인신고일 (YYYY-MM-DD)

  @Column({ name: 'child_count', type: 'int', nullable: true })
  childCount: number | null;            // 자녀 수 (미성년)

  @Column({ name: 'is_first_time_home_buyer', nullable: true })
  isFirstTimeHomeBuyer: boolean | null;  // 생애최초 주택구입 여부

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
