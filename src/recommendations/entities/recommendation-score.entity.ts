import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Announcement } from '../../announcements/entities/announcement.entity';

export type ScoreGrade = 'high' | 'medium' | 'low';

@Entity('recommendation_scores')
@Unique(['userId', 'announcementId'])
export class RecommendationScore {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id' })
  userId: string;

  @Column({ name: 'announcement_id' })
  announcementId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;

  @ManyToOne(() => Announcement)
  @JoinColumn({ name: 'announcement_id' })
  announcement: Announcement;

  @Column({ type: 'decimal', precision: 5, scale: 2 })
  score: number;                   // 0.00 ~ 100.00

  @Column({ type: 'enum', enum: ['high', 'medium', 'low'] })
  grade: ScoreGrade;

  @Column({ type: 'text', nullable: true })
  reason: string | null;           // 추천 근거 요약

  @CreateDateColumn({ name: 'calculated_at' })
  calculatedAt: Date;
}
