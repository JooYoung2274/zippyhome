import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { UserProfile } from './entities/user-profile.entity';
import { User } from '../auth/entities/user.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ProfileResponseDto } from './dto/profile-response.dto';
import { Post } from '../community/entities/post.entity';
import { Comment } from '../community/entities/comment.entity';
import { RecommendationScore } from '../recommendations/entities/recommendation-score.entity';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserProfile)
    private readonly profileRepo: Repository<UserProfile>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly dataSource: DataSource,
  ) {}

  async getProfile(userId: string): Promise<ProfileResponseDto> {
    let profile = await this.profileRepo.findOne({ where: { userId } });
    if (!profile) {
      // 프로필이 없으면 빈 레코드 생성
      profile = await this.profileRepo.save(
        this.profileRepo.create({ userId }),
      );
    }
    return this.toDto(profile);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<ProfileResponseDto> {
    let profile = await this.profileRepo.findOne({ where: { userId } });
    if (!profile) {
      profile = this.profileRepo.create({ userId });
    }
    Object.assign(profile, dto);
    const saved = await this.profileRepo.save(profile);
    return this.toDto(saved);
  }

  async deleteUser(userId: string): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      await queryRunner.manager.delete(Comment, { authorId: userId });
      await queryRunner.manager.delete(Post, { authorId: userId });
      await queryRunner.manager.delete(RecommendationScore, { userId });
      await queryRunner.manager.delete(UserProfile, { userId });
      await queryRunner.manager.delete(User, { id: userId });
      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  private toDto(p: UserProfile): ProfileResponseDto {
    return {
      id: p.id,
      userId: p.userId,
      birthYear: p.birthYear,
      married: p.married,
      dependents: p.dependents,
      hasHouse: p.hasHouse,
      region: p.region,
      homelessMonths: p.homelessMonths,
      savingsMonths: p.savingsMonths,
      monthlyIncome: p.monthlyIncome ? Number(p.monthlyIncome) : null,
      netAssets: p.netAssets ? Number(p.netAssets) : null,
      preferredRegion: p.preferredRegion,
      preferredPriceMin: p.preferredPriceMin ? Number(p.preferredPriceMin) : null,
      preferredPriceMax: p.preferredPriceMax ? Number(p.preferredPriceMax) : null,
      preferredAreaMin: p.preferredAreaMin,
      preferredAreaMax: p.preferredAreaMax,
      updatedAt: p.updatedAt,
    };
  }
}
