import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Announcement } from './entities/announcement.entity';
import { AnnouncementDetail } from './entities/announcement-detail.entity';
import { UnitType } from './entities/unit-type.entity';
import { ErrorHistory } from './entities/error-history.entity';
import { CompetitionHistory } from './entities/competition-history.entity';
import { PdfExtractorService } from './pdf-extractor.service';
import { OllamaService } from './ollama.service';
import { AnnouncementsService } from './announcements.service';
import { AnnouncementsController } from './announcements.controller';
import { RealEstatePriceService } from './real-estate-price.service';
import { NearbyInfraService } from './nearby-infra.service';
import { CompetitionRateService } from './competition-rate.service';
import { InvestmentAnalysisService } from './investment-analysis.service';
import { WinningProbabilityService } from './winning-probability.service';
import { ChecklistService } from './checklist.service';

// Design Ref: §2 — Option C Pragmatic, 단일 모듈 구조
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Announcement,
      AnnouncementDetail,
      UnitType,
      ErrorHistory,
      CompetitionHistory,
    ]),
  ],
  controllers: [AnnouncementsController],
  providers: [
    AnnouncementsService,
    PdfExtractorService,
    OllamaService,
    RealEstatePriceService,
    NearbyInfraService,
    CompetitionRateService,
    InvestmentAnalysisService,
    WinningProbabilityService,
    ChecklistService,
  ],
  exports: [AnnouncementsService],
})
export class AnnouncementsModule {}
