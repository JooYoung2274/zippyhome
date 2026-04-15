import {
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Announcement } from '../announcements/entities/announcement.entity';
import { AnnouncementDetail } from '../announcements/entities/announcement-detail.entity';
import { UnitType } from '../announcements/entities/unit-type.entity';
import { User } from '../auth/entities/user.entity';
import { Post } from '../community/entities/post.entity';
import { Comment } from '../community/entities/comment.entity';
import { Notice } from './entities/notice.entity';
import { FeaturedAnnouncement } from './entities/featured-announcement.entity';
import { UpdateAnnouncementDto } from './dto/update-announcement.dto';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectRepository(Announcement)
    private readonly announcementRepo: Repository<Announcement>,
    @InjectRepository(AnnouncementDetail)
    private readonly detailRepo: Repository<AnnouncementDetail>,
    @InjectRepository(UnitType)
    private readonly unitTypeRepo: Repository<UnitType>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Post)
    private readonly postRepo: Repository<Post>,
    @InjectRepository(Comment)
    private readonly commentRepo: Repository<Comment>,
    @InjectRepository(Notice)
    private readonly noticeRepo: Repository<Notice>,
    @InjectRepository(FeaturedAnnouncement)
    private readonly featuredRepo: Repository<FeaturedAnnouncement>,
  ) {}

  // ── 공고 관리 ──────────────────────────────────────────────
  async updateAnnouncement(id: string, dto: UpdateAnnouncementDto): Promise<Announcement> {
    const announcement = await this.announcementRepo.findOne({ where: { id } });
    if (!announcement) throw new NotFoundException('공고를 찾을 수 없습니다.');

    Object.assign(announcement, dto);
    return this.announcementRepo.save(announcement);
  }

  async deleteAnnouncement(id: string): Promise<void> {
    const announcement = await this.announcementRepo.findOne({ where: { id } });
    if (!announcement) throw new NotFoundException('공고를 찾을 수 없습니다.');

    await this.announcementRepo.remove(announcement);
    this.logger.log(`공고 삭제: ${id}`);
  }

  async getStats(): Promise<{
    total: number;
    done: number;
    failed: number;
    processing: number;
  }> {
    const [total, done, failed, processing] = await Promise.all([
      this.announcementRepo.count(),
      this.announcementRepo.count({ where: { status: 'done' } }),
      this.announcementRepo.count({ where: { status: 'failed' } }),
      this.announcementRepo.count({ where: { status: 'processing' } }),
    ]);
    return { total, done, failed, processing };
  }

  async getFailedAnnouncements(): Promise<Announcement[]> {
    return this.announcementRepo.find({
      where: { status: 'failed' },
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  // ── 유저 관리 ──────────────────────────────────────────────
  async getUsers(page: number, limit: number): Promise<{ items: User[]; total: number }> {
    const [items, total] = await this.userRepo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  async blacklistUser(userId: string, reason: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('유저를 찾을 수 없습니다.');

    user.isBlacklisted = true;
    user.blacklistReason = reason ?? null;
    await this.userRepo.save(user);
    this.logger.log(`블랙리스트 처리: userId=${userId}, reason=${reason}`);
  }

  async unblacklistUser(userId: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('유저를 찾을 수 없습니다.');

    user.isBlacklisted = false;
    user.blacklistReason = null;
    await this.userRepo.save(user);
    this.logger.log(`블랙리스트 해제: userId=${userId}`);
  }

  // ── 게시물 관리 ────────────────────────────────────────────
  async getPosts(page: number, limit: number): Promise<{ items: Post[]; total: number }> {
    const [items, total] = await this.postRepo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  async deletePost(postId: string): Promise<void> {
    const post = await this.postRepo.findOne({ where: { id: postId } });
    if (!post) throw new NotFoundException('게시물을 찾을 수 없습니다.');

    await this.postRepo.remove(post);
    this.logger.log(`게시물 삭제 (어드민): postId=${postId}`);
  }

  // ── 공지사항 ───────────────────────────────────────────────
  async getNotices(): Promise<Notice[]> {
    return this.noticeRepo.find({
      order: { isPinned: 'DESC', createdAt: 'DESC' },
    });
  }

  async getActiveNotices(
    category?: 'service' | 'update' | 'event' | 'urgent',
    page = 1,
    limit = 10,
  ): Promise<{ items: Notice[]; total: number; page: number; limit: number; totalPages: number }> {
    const where: Record<string, unknown> = { isActive: true };
    if (category) where['category'] = category;

    const [items, total] = await this.noticeRepo.findAndCount({
      where,
      order: { isPinned: 'DESC', createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getNoticeById(id: string): Promise<Notice> {
    const notice = await this.noticeRepo.findOne({ where: { id, isActive: true } });
    if (!notice) throw new NotFoundException('공지사항을 찾을 수 없습니다.');
    return notice;
  }

  async createNotice(
    authorId: string,
    title: string,
    content: string,
    isPinned?: boolean,
    category?: 'service' | 'update' | 'event' | 'urgent',
  ): Promise<Notice> {
    const notice = this.noticeRepo.create({
      authorId,
      title,
      content,
      isPinned: isPinned ?? false,
      category: category ?? 'service',
    });
    const saved = await this.noticeRepo.save(notice);
    this.logger.log(`공지사항 생성: id=${saved.id}, authorId=${authorId}, category=${saved.category}`);
    return saved;
  }

  async updateNotice(
    id: string,
    data: { title?: string; content?: string; isPinned?: boolean; isActive?: boolean },
  ): Promise<Notice> {
    const notice = await this.noticeRepo.findOne({ where: { id } });
    if (!notice) throw new NotFoundException('공지사항을 찾을 수 없습니다.');

    Object.assign(notice, data);
    const saved = await this.noticeRepo.save(notice);
    this.logger.log(`공지사항 수정: id=${id}`);
    return saved;
  }

  async deleteNotice(id: string): Promise<void> {
    const notice = await this.noticeRepo.findOne({ where: { id } });
    if (!notice) throw new NotFoundException('공지사항을 찾을 수 없습니다.');

    await this.noticeRepo.remove(notice);
    this.logger.log(`공지사항 삭제: id=${id}`);
  }

  // ── 홈 배너 공고 ───────────────────────────────────────────
  async getFeatured(): Promise<FeaturedAnnouncement[]> {
    return this.featuredRepo.find({
      relations: ['announcement'],
      order: { displayOrder: 'ASC' },
    });
  }

  async getActiveFeatured(): Promise<FeaturedAnnouncement[]> {
    return this.featuredRepo.find({
      where: { isActive: true },
      relations: ['announcement'],
      order: { displayOrder: 'ASC' },
    });
  }

  async addFeatured(
    announcementId: string,
    order?: number,
  ): Promise<FeaturedAnnouncement> {
    const announcement = await this.announcementRepo.findOne({ where: { id: announcementId } });
    if (!announcement) throw new NotFoundException('공고를 찾을 수 없습니다.');

    const featured = this.featuredRepo.create({
      announcementId,
      displayOrder: order ?? 0,
    });
    const saved = await this.featuredRepo.save(featured);
    this.logger.log(`배너 추가: id=${saved.id}, announcementId=${announcementId}`);
    return saved;
  }

  async removeFeatured(id: string): Promise<void> {
    const featured = await this.featuredRepo.findOne({ where: { id } });
    if (!featured) throw new NotFoundException('배너를 찾을 수 없습니다.');

    await this.featuredRepo.remove(featured);
    this.logger.log(`배너 해제: id=${id}`);
  }

  async reorderFeatured(id: string, order: number): Promise<void> {
    const featured = await this.featuredRepo.findOne({ where: { id } });
    if (!featured) throw new NotFoundException('배너를 찾을 수 없습니다.');

    featured.displayOrder = order;
    await this.featuredRepo.save(featured);
    this.logger.log(`배너 순서 변경: id=${id}, order=${order}`);
  }
}
