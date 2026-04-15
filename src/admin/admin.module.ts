import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Announcement } from '../announcements/entities/announcement.entity';
import { AnnouncementDetail } from '../announcements/entities/announcement-detail.entity';
import { UnitType } from '../announcements/entities/unit-type.entity';
import { User } from '../auth/entities/user.entity';
import { Post } from '../community/entities/post.entity';
import { Comment } from '../community/entities/comment.entity';
import { Notice } from './entities/notice.entity';
import { FeaturedAnnouncement } from './entities/featured-announcement.entity';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { NoticesController } from './notices.controller';
import { FeaturedController } from './featured.controller';
import { AuthModule } from '../auth/auth.module';
import { SchedulerModule } from '../scheduler/scheduler.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Announcement,
      AnnouncementDetail,
      UnitType,
      User,
      Post,
      Comment,
      Notice,
      FeaturedAnnouncement,
    ]),
    AuthModule,
    SchedulerModule,
  ],
  controllers: [AdminController, NoticesController, FeaturedController],
  providers: [AdminService],
})
export class AdminModule {}
