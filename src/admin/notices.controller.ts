import { Controller, Get, Param, Query } from '@nestjs/common';
import { AdminService } from './admin.service';
import { Notice } from './entities/notice.entity';
import { GetActiveNoticesDto } from './dto/get-active-notices.dto';

@Controller('notices')
export class NoticesController {
  constructor(private readonly adminService: AdminService) {}

  @Get('active')
  async getActiveNotices(
    @Query() query: GetActiveNoticesDto,
  ): Promise<{ items: Notice[]; total: number; page: number; limit: number; totalPages: number }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    return this.adminService.getActiveNotices(query.category, page, limit);
  }

  @Get(':id')
  async getNoticeById(@Param('id') id: string): Promise<Notice> {
    return this.adminService.getNoticeById(id);
  }
}
