import { Controller, Get } from '@nestjs/common';
import { AdminService } from './admin.service';
import { FeaturedAnnouncement } from './entities/featured-announcement.entity';

@Controller('featured')
export class FeaturedController {
  constructor(private readonly adminService: AdminService) {}

  @Get()
  async getActiveFeatured(): Promise<FeaturedAnnouncement[]> {
    return this.adminService.getActiveFeatured();
  }
}
