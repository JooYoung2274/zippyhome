// Design Ref: §3.1 — Announcement Entity (공고 기본 정보)
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
  OneToMany,
} from 'typeorm';
import { AnnouncementDetail } from './announcement-detail.entity';
import { UnitType } from './unit-type.entity';

export type AnnouncementStatus = 'pending' | 'processing' | 'done' | 'failed';
export type SupplyType = 'public' | 'private' | null;

@Entity('announcements')
export class Announcement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'original_filename' })
  originalFilename: string;

  @Column({ name: 'file_path' })
  filePath: string;

  @Column({
    type: 'enum',
    enum: ['pending', 'processing', 'done', 'failed'],
    default: 'pending',
  })
  status: AnnouncementStatus;

  // 공급 유형: public(공공) / private(민간) — 업로드 시 선택 또는 AI 분석 후 설정
  @Column({
    name: 'supply_type',
    type: 'enum',
    enum: ['public', 'private'],
    nullable: true,
  })
  supplyType: 'public' | 'private' | null;

  @Column({ name: 'raw_text', type: 'text', nullable: true })
  rawText: string | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @OneToOne(() => AnnouncementDetail, (detail) => detail.announcement, {
    cascade: true,
    eager: true,
  })
  detail: AnnouncementDetail;

  @OneToMany(() => UnitType, (unit) => unit.announcement, {
    cascade: true,
    eager: true,
  })
  unitTypes: UnitType[];
}
