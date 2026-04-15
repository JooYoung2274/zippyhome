import { Controller, Get, Post, Param, Body, UseGuards, Request } from '@nestjs/common';
import { RecommendationsService } from './recommendations.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  RecommendationListResponseDto,
  RecommendationDetailDto,
  AiAnalysisResponseDto,
  CompareResponseDto,
  ChatResponseDto,
} from './dto/recommendation-response.dto';

@Controller('recommendations')
@UseGuards(JwtAuthGuard)
export class RecommendationsController {
  constructor(private readonly recommendationsService: RecommendationsService) {}

  // 내 조건 기반 추천 공고 목록 (점수 내림차순)
  @Get()
  async getRecommendations(
    @Request() req: any,
  ): Promise<RecommendationListResponseDto> {
    return this.recommendationsService.getRecommendations(req.user.id);
  }

  // 특정 공고에 대한 내 점수 + 항목별 분석
  @Get(':announcementId')
  async getDetail(
    @Request() req: any,
    @Param('announcementId') announcementId: string,
  ): Promise<RecommendationDetailDto> {
    return this.recommendationsService.getRecommendationDetail(
      req.user.id,
      announcementId,
    );
  }

  // AI 기반 개인화 당첨 확률 분석
  @Get(':announcementId/ai-analysis')
  async getAiAnalysis(
    @Request() req: any,
    @Param('announcementId') announcementId: string,
  ): Promise<AiAnalysisResponseDto> {
    return this.recommendationsService.getAiAnalysis(
      req.user.id,
      announcementId,
    );
  }

  @Post('chat')
  async chat(
    @Request() req: any,
    @Body('question') question: string,
    @Body('announcementId') announcementId?: string,
  ): Promise<ChatResponseDto> {
    return this.recommendationsService.chat(req.user.id, question, announcementId);
  }

  // 2-3개 공고 비교 분석
  @Post('compare')
  async compareAnnouncements(
    @Request() req: any,
    @Body('announcementIds') announcementIds: string[],
  ): Promise<CompareResponseDto> {
    return this.recommendationsService.compareAnnouncements(req.user.id, announcementIds);
  }
}
