import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('competition_history')
export class CompetitionHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  region: string; // 시군구

  @Column({ type: 'decimal' })
  area: number; // 전용면적

  @Column({ name: 'supply_type' })
  supplyType: string; // public/private

  @Column({ type: 'decimal', name: 'competition_rate' })
  competitionRate: number;

  @Column({ name: 'deal_year' })
  dealYear: number;

  @Column({ nullable: true })
  name: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
