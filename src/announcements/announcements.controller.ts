// Design Ref: §5.1 — AnnouncementsController, Multer FileInterceptor
import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  BadRequestException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AnnouncementsService } from './announcements.service';
import { RealEstatePriceService } from './real-estate-price.service';
import type { GapAnalysisResult } from './real-estate-price.service';
import { NearbyInfraService } from './nearby-infra.service';
import { CompetitionRateService } from './competition-rate.service';
import { InvestmentAnalysisService } from './investment-analysis.service';
import { WinningProbabilityService } from './winning-probability.service';
import { ChecklistService } from './checklist.service';
import { UploadResponseDto } from './dto/upload-response.dto';
import { AnnouncementResponseDto } from './dto/announcement-response.dto';
import { ListAnnouncementsQueryDto } from './dto/list-announcements-query.dto';
import { AnnouncementListResponseDto } from './dto/announcement-list-item.dto';

@Controller('announcements')
export class AnnouncementsController {
  constructor(
    private readonly announcementsService: AnnouncementsService,
    private readonly realEstatePriceService: RealEstatePriceService,
    private readonly nearbyInfraService: NearbyInfraService,
    private readonly competitionRateService: CompetitionRateService,
    private readonly investmentAnalysisService: InvestmentAnalysisService,
    private readonly winningProbabilityService: WinningProbabilityService,
    private readonly checklistService: ChecklistService,
    private readonly config: ConfigService,
  ) {}

  // Phase 1: GET /announcements — 목록/필터/검색/페이지네이션
  @Get()
  async findAll(
    @Query() query: ListAnnouncementsQueryDto,
  ): Promise<AnnouncementListResponseDto> {
    return this.announcementsService.findAll(query);
  }

  // Design Ref: §4.1 — POST /announcements/upload
  @Post('upload')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (req, file, cb) => {
          const uploadPath = process.env.UPLOAD_PATH ?? './uploads';
          cb(null, uploadPath);
        },
        filename: (req, file, cb) => {
          // 파일명 충돌 방지: uuid + 원본 확장자
          cb(null, `${uuidv4()}${extname(file.originalname)}`);
        },
      }),
      // Design Ref: §7 — PDF만 허용
      fileFilter: (req, file, cb) => {
        if (file.mimetype !== 'application/pdf') {
          return cb(new BadRequestException('PDF 파일만 업로드 가능합니다.'), false);
        }
        cb(null, true);
      },
      limits: {
        fileSize: parseInt(process.env.MAX_FILE_SIZE ?? '52428800', 10), // 50MB
      },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<UploadResponseDto> {
    if (!file) {
      throw new BadRequestException('파일을 선택해주세요.');
    }
    return this.announcementsService.upload(file);
  }

  // B2/C4 — GET /announcements/:id/market-price
  @Get(':id/market-price')
  async getMarketPrice(@Param('id') id: string): Promise<GapAnalysisResult> {
    const announcement = await this.announcementsService.findOne(id);
    const detail = announcement.detail;
    if (!detail) {
      return {
        averageMarketPrice: null,
        gapPercent: null,
        gapAmount: null,
        verdict: '비교 불가' as const,
        transactionCount: 0,
      };
    }

    const area =
      announcement.unitTypes?.length > 0 ? (announcement.unitTypes[0].area ?? 85) : 85;

    return this.realEstatePriceService.analyzeGap(
      detail.location ?? '',
      detail.priceMin ?? 0,
      detail.priceMax ?? 0,
      area,
    );
  }

  // C4 — GET /announcements/:id/similar
  @Get(':id/similar')
  async getSimilar(@Param('id') id: string) {
    return this.announcementsService.findSimilar(id);
  }

  // B4 — GET /announcements/:id/nearby-infra
  @Get(':id/nearby-infra')
  async getNearbyInfra(@Param('id') id: string) {
    const announcement = await this.announcementsService.findOne(id);
    const location = announcement.detail?.location ?? '';
    if (!location) return null;
    return this.nearbyInfraService.getInfra(location);
  }

  // B5 — GET /announcements/:id/competition-rate
  @Get(':id/competition-rate')
  async getCompetitionRate(@Param('id') id: string) {
    const announcement = await this.announcementsService.findOne(id);
    const detail = announcement.detail;
    const location = detail?.location ?? '';
    const area = announcement.unitTypes?.[0]?.area ?? 85;
    const supplyType = (announcement as any).supplyType ?? 'private';
    return this.competitionRateService.getHistoricalRates(location, Number(area), supplyType);
  }

  // C5 — GET /announcements/:id/investment
  @Get(':id/investment')
  async getInvestmentAnalysis(@Param('id') id: string) {
    const announcement = await this.announcementsService.findOne(id);
    const detail = announcement.detail;
    if (!detail) return null;
    const area = announcement.unitTypes?.[0]?.area ?? 85;
    const supplyType = (announcement as any).supplyType ?? 'private';
    return this.investmentAnalysisService.analyze({
      location: detail.location ?? '',
      priceMin: detail.priceMin ?? 0,
      priceMax: detail.priceMax ?? 0,
      totalUnits: detail.totalUnits ?? 0,
      area: Number(area),
      supplyType,
    });
  }

  // C6 — GET /announcements/:id/winning-probability?score=N
  @Get(':id/winning-probability')
  async getWinningProbability(
    @Param('id') id: string,
    @Query('score') scoreStr: string,
  ) {
    const announcement = await this.announcementsService.findOne(id);
    const detail = announcement.detail;
    const userScore = parseInt(scoreStr ?? '0', 10) || 0;
    const totalUnits = detail?.totalUnits ?? 100;
    const supplyType: 'public' | 'private' =
      ((announcement as any).supplyType as 'public' | 'private') ?? 'private';
    const specialSupply = detail?.specialSupply ?? undefined;
    return this.winningProbabilityService.simulate({
      totalUnits: Number(totalUnits),
      competitionRate: null,
      userScore,
      supplyType,
      specialSupply: specialSupply ?? undefined,
    });
  }

  // C8 — GET /announcements/:id/checklist
  @Get(':id/checklist')
  async getChecklist(@Param('id') id: string) {
    const announcement = await this.announcementsService.findOne(id);
    const detail = announcement.detail;
    const supplyType: 'public' | 'private' =
      ((announcement as any).supplyType as 'public' | 'private') ?? 'private';
    const priceCapApplied = detail?.priceCapApplied ?? null;
    // 특별공급 유형: specialSupply 첫 번째 키로 추정
    const specialSupplyType = detail?.specialSupply
      ? Object.keys(detail.specialSupply)[0]
      : undefined;
    return this.checklistService.generate({ supplyType, specialSupplyType, priceCapApplied });
  }

  // Design Ref: §4.2 — GET /announcements/:id
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<AnnouncementResponseDto> {
    return this.announcementsService.findOne(id);
  }
}
