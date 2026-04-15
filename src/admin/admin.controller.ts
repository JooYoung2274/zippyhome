import {
  Controller,
  Get,
  Patch,
  Delete,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Request,
} from '@nestjs/common';
import { AdminService } from './admin.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { UpdateAnnouncementDto } from './dto/update-announcement.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly schedulerService: SchedulerService,
  ) {}

  // 공고 수정
  @Patch('announcements/:id')
  async updateAnnouncement(
    @Param('id') id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.adminService.updateAnnouncement(id, dto);
  }

  // 공고 삭제
  @Delete('announcements/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAnnouncement(@Param('id') id: string): Promise<void> {
    return this.adminService.deleteAnnouncement(id);
  }

  // 공고 통계 (전체/완료/실패/처리중)
  @Get('stats')
  async getStats() {
    return this.adminService.getStats();
  }

  // 실패 공고 목록
  @Get('announcements/failed')
  async getFailedAnnouncements() {
    return this.adminService.getFailedAnnouncements();
  }

  // 실패 공고 재시도
  @Post('announcements/:id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retryAnnouncement(@Param('id') id: string) {
    this.schedulerService.retryFailed(id).catch(() => {});
    return { message: '재분석을 시작했습니다.' };
  }

  // 수집 스케줄러 상태 조회
  @Get('scheduler/status')
  getSchedulerStatus() {
    return this.schedulerService.getStatus();
  }

  // 수동 수집 트리거
  @Post('scheduler/run')
  @HttpCode(HttpStatus.ACCEPTED)
  async runScheduler() {
    const result = await this.schedulerService.manualCollection();
    return result;
  }

  // ── 유저 관리 ──────────────────────────────────────────────
  @Get('users')
  async getUsers(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.adminService.getUsers(Number(page), Number(limit));
  }

  @Patch('users/:id/blacklist')
  async blacklistUser(
    @Param('id') id: string,
    @Body('reason') reason: string,
  ) {
    await this.adminService.blacklistUser(id, reason);
    return { message: '블랙리스트 처리되었습니다.' };
  }

  @Patch('users/:id/unblacklist')
  async unblacklistUser(@Param('id') id: string) {
    await this.adminService.unblacklistUser(id);
    return { message: '블랙리스트가 해제되었습니다.' };
  }

  // ── 게시물 관리 ────────────────────────────────────────────
  @Get('posts')
  async getPosts(
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    return this.adminService.getPosts(Number(page), Number(limit));
  }

  @Delete('posts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deletePost(@Param('id') id: string): Promise<void> {
    return this.adminService.deletePost(id);
  }

  // ── 공지사항 관리 ──────────────────────────────────────────
  @Get('notices')
  async getNotices() {
    return this.adminService.getNotices();
  }

  @Post('notices')
  async createNotice(
    @Request() req: any,
    @Body('title') title: string,
    @Body('content') content: string,
    @Body('isPinned') isPinned?: boolean,
    @Body('category') category?: 'service' | 'update' | 'event' | 'urgent',
  ) {
    return this.adminService.createNotice(req.user.userId ?? req.user.sub, title, content, isPinned, category);
  }

  @Patch('notices/:id')
  async updateNotice(
    @Param('id') id: string,
    @Body() data: { title?: string; content?: string; isPinned?: boolean; isActive?: boolean },
  ) {
    return this.adminService.updateNotice(id, data);
  }

  @Delete('notices/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteNotice(@Param('id') id: string): Promise<void> {
    return this.adminService.deleteNotice(id);
  }

  // ── 홈 배너 공고 ───────────────────────────────────────────
  @Get('featured')
  async getFeatured() {
    return this.adminService.getFeatured();
  }

  @Post('featured')
  async addFeatured(
    @Body('announcementId') announcementId: string,
    @Body('displayOrder') displayOrder?: number,
  ) {
    return this.adminService.addFeatured(announcementId, displayOrder);
  }

  @Delete('featured/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeFeatured(@Param('id') id: string): Promise<void> {
    return this.adminService.removeFeatured(id);
  }

  @Patch('featured/:id/order')
  async reorderFeatured(
    @Param('id') id: string,
    @Body('displayOrder') displayOrder: number,
  ) {
    await this.adminService.reorderFeatured(id, displayOrder);
    return { message: '순서가 변경되었습니다.' };
  }
}
