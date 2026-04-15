// Design Ref: §8.2 — TypeORM 설정, synchronize:true (dev only)
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AnnouncementsModule } from './announcements/announcements.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RecommendationsModule } from './recommendations/recommendations.module';
import { AdminModule } from './admin/admin.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { CommunityModule } from './community/community.module';
import { Announcement } from './announcements/entities/announcement.entity';
import { AnnouncementDetail } from './announcements/entities/announcement-detail.entity';
import { UnitType } from './announcements/entities/unit-type.entity';
import { ErrorHistory } from './announcements/entities/error-history.entity';
import { User } from './auth/entities/user.entity';
import { UserProfile } from './users/entities/user-profile.entity';
import { RecommendationScore } from './recommendations/entities/recommendation-score.entity';
import { Post } from './community/entities/post.entity';
import { Comment } from './community/entities/comment.entity';
import { CompetitionHistory } from './announcements/entities/competition-history.entity';
import { Notice } from './admin/entities/notice.entity';
import { FeaturedAnnouncement } from './admin/entities/featured-announcement.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DATABASE_HOST', 'localhost'),
        port: config.get<number>('DATABASE_PORT', 5432),
        username: config.get<string>('DATABASE_USER', 'postgres'),
        password: config.get<string>('DATABASE_PASSWORD', 'password'),
        database: config.get<string>('DATABASE_NAME', 'house_db'),
        entities: [Announcement, AnnouncementDetail, UnitType, ErrorHistory, User, UserProfile, RecommendationScore, Post, Comment, CompetitionHistory, Notice, FeaturedAnnouncement],
        synchronize: true, // dev only — prod에서 migration으로 교체
      }),
    }),
    AnnouncementsModule,
    AuthModule,
    UsersModule,
    RecommendationsModule,
    AdminModule,
    SchedulerModule,
    CommunityModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
