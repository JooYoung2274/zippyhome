import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RecommendationScore } from './entities/recommendation-score.entity';
import { Announcement } from '../announcements/entities/announcement.entity';
import { UserProfile } from '../users/entities/user-profile.entity';
import { RecommendationsService } from './recommendations.service';
import { RecommendationsController } from './recommendations.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([RecommendationScore, Announcement, UserProfile]),
    AuthModule,
  ],
  controllers: [RecommendationsController],
  providers: [RecommendationsService],
})
export class RecommendationsModule {}
