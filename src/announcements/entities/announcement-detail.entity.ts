// Design Ref: §3.2 — AnnouncementDetail Entity (AI 추출 구조화 정보)
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { Announcement } from './announcement.entity';

@Entity('announcement_details')
export class AnnouncementDetail {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'announcement_id' })
  announcementId: string;

  @OneToOne(() => Announcement, (a) => a.detail)
  @JoinColumn({ name: 'announcement_id' })
  announcement: Announcement;

  @Column({ nullable: true })
  name: string | null; // 공고명

  @Column({ nullable: true })
  developer: string | null; // 시행사/건설사

  @Column({ nullable: true })
  location: string | null; // 주소

  @Column({ name: 'total_units', type: 'bigint', nullable: true })
  totalUnits: number | null; // 총 공급세대수

  @Column({ name: 'price_min', type: 'bigint', nullable: true })
  priceMin: number | null; // 최저 분양가 (원)

  @Column({ name: 'price_max', type: 'bigint', nullable: true })
  priceMax: number | null; // 최고 분양가 (원)

  @Column({ name: 'apply_start_date', type: 'date', nullable: true })
  applyStartDate: string | null; // YYYY-MM-DD

  @Column({ name: 'apply_end_date', type: 'date', nullable: true })
  applyEndDate: string | null;

  @Column({ name: 'move_in_date', type: 'date', nullable: true })
  moveInDate: string | null;

  @Column({ name: 'summary_text', type: 'text', nullable: true })
  summaryText: string | null;

  @Column({ name: 'structured_summary', type: 'jsonb', nullable: true })
  structuredSummary: {
    keyAdvantages: string[];
    cautions: string[];
    winConditions: string;
    competitionLevel: '높음' | '보통' | '낮음';
    oneLiner: string;
  } | null;

  @Column({ name: 'parsing_confidence', nullable: true })
  parsingConfidence: 'high' | 'medium' | 'low' | null;

  @Column({ name: 'winner_announce_date', type: 'date', nullable: true })
  winnerAnnounceDate: string | null;

  @Column({ name: 'contract_start_date', type: 'date', nullable: true })
  contractStartDate: string | null;

  @Column({ name: 'contract_end_date', type: 'date', nullable: true })
  contractEndDate: string | null;

  @Column({ name: 'special_supply', type: 'jsonb', nullable: true })
  specialSupply: Record<string, number> | null;

  @Column({ name: 'transfer_restriction', type: 'text', nullable: true })
  transferRestriction: string | null; // 전매제한 기간

  @Column({ name: 'residence_requirement', type: 'text', nullable: true })
  residenceRequirement: string | null; // 거주지역 제한

  @Column({ name: 'income_requirement', type: 'text', nullable: true })
  incomeRequirement: string | null; // 소득/자산 기준

  @Column({ name: 'payment_schedule', type: 'jsonb', nullable: true })
  paymentSchedule: { deposit?: string; interim?: string; balance?: string } | null; // 납부 일정

  @Column({ name: 'constructor_name', type: 'text', nullable: true })
  constructorName: string | null; // 시공사

  @Column({ name: 'price_cap_applied', type: 'boolean', nullable: true })
  priceCapApplied: boolean | null; // 분양가 상한제 적용 여부

  @Column({ name: 'balcony_expansion', type: 'jsonb', nullable: true })
  balconyExpansion: { available: boolean; cost?: string } | null;

  @Column({ name: 'floor_prices', type: 'jsonb', nullable: true })
  floorPrices: Array<{ floor: string; price: number }> | null;
}
