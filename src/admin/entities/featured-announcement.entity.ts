import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Announcement } from '../../announcements/entities/announcement.entity';

@Entity('featured_announcements')
export class FeaturedAnnouncement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'announcement_id' })
  announcementId: string;

  @Column({ name: 'display_order', default: 0 })
  displayOrder: number;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @ManyToOne(() => Announcement)
  @JoinColumn({ name: 'announcement_id' })
  announcement: Announcement;
}
