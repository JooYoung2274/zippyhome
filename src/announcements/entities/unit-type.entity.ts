// Design Ref: §3.3 — UnitType Entity (평형/타입별 정보)
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Announcement } from './announcement.entity';

@Entity('unit_types')
export class UnitType {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'announcement_id' })
  announcementId: string;

  @ManyToOne(() => Announcement, (a) => a.unitTypes)
  @JoinColumn({ name: 'announcement_id' })
  announcement: Announcement;

  @Column({ name: 'type_name', nullable: true })
  typeName: string | null; // 예: 84A, 59B

  @Column({ type: 'decimal', precision: 6, scale: 2, nullable: true })
  area: number | null; // 전용면적 (㎡)

  @Column({ name: 'supply_count', type: 'bigint', nullable: true })
  supplyCount: number | null; // 공급세대수

  @Column({ type: 'bigint', nullable: true })
  price: number | null; // 분양가 (원)
}
