// Design Ref: §5.2 — AnnouncementsService, 오케스트레이션 레이어
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, ILike, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Announcement } from './entities/announcement.entity';
import { AnnouncementDetail } from './entities/announcement-detail.entity';
import { UnitType } from './entities/unit-type.entity';
import { ErrorHistory } from './entities/error-history.entity';
import { PdfExtractorService } from './pdf-extractor.service';
import { OllamaService } from './ollama.service';
import { UploadResponseDto } from './dto/upload-response.dto';
import { AnnouncementResponseDto } from './dto/announcement-response.dto';
import { ListAnnouncementsQueryDto } from './dto/list-announcements-query.dto';
import { AnnouncementListItemDto, AnnouncementListResponseDto } from './dto/announcement-list-item.dto';

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(
    @InjectRepository(Announcement)
    private readonly announcementRepo: Repository<Announcement>,
    @InjectRepository(AnnouncementDetail)
    private readonly detailRepo: Repository<AnnouncementDetail>,
    @InjectRepository(UnitType)
    private readonly unitTypeRepo: Repository<UnitType>,
    @InjectRepository(ErrorHistory)
    private readonly errorHistoryRepo: Repository<ErrorHistory>,
    private readonly pdfExtractor: PdfExtractorService,
    private readonly ollamaService: OllamaService,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  // Phase 1: 공고 목록 조회 (페이지네이션 + 필터 + 키워드 검색)
  async findAll(query: ListAnnouncementsQueryDto): Promise<AnnouncementListResponseDto> {
    const { keyword, supplyType, status, sort, page = 1, limit = 20 } = query;

    const where: Record<string, any> = {};
    if (status) where.status = status;
    if (supplyType) where.supplyType = supplyType;

    // 키워드는 공고명(detail.name) 또는 위치(detail.location) 검색
    const qb = this.announcementRepo
      .createQueryBuilder('a')
      .leftJoinAndSelect('a.detail', 'detail')
      .where(status ? 'a.status = :status' : '1=1', { status })
      .andWhere(supplyType ? 'a.supplyType = :supplyType' : '1=1', { supplyType });

    if (keyword) {
      qb.andWhere(
        '(detail.name ILIKE :kw OR detail.location ILIKE :kw OR a.originalFilename ILIKE :kw)',
        { kw: `%${keyword}%` },
      );
    }

    switch (sort) {
      case 'date_asc':
        qb.orderBy('a.createdAt', 'ASC');
        break;
      case 'name_asc':
        qb.orderBy('detail.name', 'ASC', 'NULLS LAST');
        break;
      default: // date_desc
        qb.orderBy('a.createdAt', 'DESC');
    }

    const offset = (page - 1) * limit;
    qb.skip(offset).take(limit);

    const [rows, total] = await qb.getManyAndCount();

    const items: AnnouncementListItemDto[] = rows.map((a) => ({
      id: a.id,
      status: a.status,
      originalFilename: a.originalFilename,
      supplyType: a.supplyType,
      createdAt: a.createdAt,
      name: a.detail?.name ?? null,
      location: a.detail?.location ?? null,
      totalUnits: this.toNum(a.detail?.totalUnits) ?? null,
      applyStartDate: a.detail?.applyStartDate ?? null,
      applyEndDate: a.detail?.applyEndDate ?? null,
      priceMin: this.toNum(a.detail?.priceMin) ?? null,
      priceMax: this.toNum(a.detail?.priceMax) ?? null,
      summaryText: a.detail?.summaryText ?? null,
    }));

    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // Plan SC: PDF 업로드 후 분석 시작 → 즉시 202 응답
  async upload(file: Express.Multer.File): Promise<UploadResponseDto> {
    // 중복 파일명 체크 — 동일한 originalFilename이 존재하면 기존 레코드 반환
    const existing = await this.announcementRepo.findOne({
      where: { originalFilename: file.originalname },
    });
    if (existing) {
      this.logger.log(`중복 공고 감지, 기존 레코드 반환: ${existing.id} (${file.originalname})`);
      return { id: existing.id, status: existing.status, message: '이미 등록된 공고입니다.' };
    }

    const announcement = this.announcementRepo.create({
      originalFilename: file.originalname,
      filePath: file.path,
      status: 'pending',
    });
    const saved = await this.announcementRepo.save(announcement);

    // Design Ref: §5.2 — fire-and-forget, 업로드 응답 즉시 반환
    this.processAsync(saved.id).catch((err) => {
      this.logger.error(`processAsync 예기치 못한 오류 (id: ${saved.id}): ${err.message}`);
    });

    return { id: saved.id, status: 'processing', message: '분석이 시작되었습니다.' };
  }

  // downloads_raw_data/ 폴더의 로컬 PDF 파일을 직접 인제스트
  async ingestLocalFile(filePath: string): Promise<{ id: string; skipped: boolean }> {
    const filename = require('path').basename(filePath);

    const existing = await this.announcementRepo.findOne({
      where: { originalFilename: filename },
    });
    if (existing) {
      return { id: existing.id, skipped: true };
    }

    const announcement = this.announcementRepo.create({
      originalFilename: filename,
      filePath,
      status: 'pending',
    });
    const saved = await this.announcementRepo.save(announcement);

    this.processAsync(saved.id).catch((err) => {
      this.logger.error(`ingestLocalFile processAsync 오류 (id: ${saved.id}): ${err.message}`);
    });

    return { id: saved.id, skipped: false };
  }

  // Design Ref: §5.2 — processAsync 흐름
  async processAsync(announcementId: string): Promise<void> {
    await this.announcementRepo.update(announcementId, { status: 'processing' });

    try {
      const announcement = await this.announcementRepo.findOneOrFail({
        where: { id: announcementId },
      });

      // Plan SC: PDF 텍스트 추출 → rawText DB 저장
      const rawText = await this.pdfExtractor.extract(announcement.filePath);
      await this.announcementRepo.update(announcementId, { rawText });

      // Plan SC: Ollama AI 분석 → 구조화 데이터 추출
      const parsed = await this.ollamaService.analyze(rawText);

      // unit_types 파싱 실패 시: 무조건 error_history 기록 후 announcement 삭제
      if (!parsed.unit_types?.length) {
        this.logger.warn(`unit_types 파싱 실패 — 저장 스킵: ${announcement.originalFilename}`);
        await this.errorHistoryRepo.save(
          this.errorHistoryRepo.create({
            originalFilename: announcement.originalFilename,
            filePath: announcement.filePath,
            errorType: 'unit_type_parse_failed',
            errorMessage: `unit_types 비어있음 (name: ${parsed.name ?? 'null'})`,
          }),
        );
        await this.announcementRepo.delete(announcementId);
        return;
      }

      // C-1 Fix: detail + units + status 원자적 저장 (QueryRunner 트랜잭션)
      const queryRunner = this.dataSource.createQueryRunner();
      await queryRunner.connect();
      await queryRunner.startTransaction();
      try {
        const detail = queryRunner.manager.create(AnnouncementDetail, {
          announcementId,
          name: parsed.name,
          developer: parsed.developer,
          location: parsed.location,
          totalUnits: parsed.total_units,
          priceMin: parsed.price_min,
          priceMax: parsed.price_max,
          applyStartDate: parsed.apply_start_date,
          applyEndDate: parsed.apply_end_date,
          moveInDate: parsed.move_in_date,
          summaryText: parsed.summary_text,
          structuredSummary: parsed.structured_summary,
          parsingConfidence: this.computeParsingConfidence(parsed),
          winnerAnnounceDate: parsed.winner_announce_date,
          contractStartDate: parsed.contract_start_date,
          contractEndDate: parsed.contract_end_date,
          specialSupply: parsed.special_supply,
          transferRestriction: parsed.transfer_restriction,
          residenceRequirement: parsed.residence_requirement,
          incomeRequirement: parsed.income_requirement,
          paymentSchedule: parsed.payment_schedule,
          constructorName: parsed.constructor_name,
          priceCapApplied: parsed.price_cap_applied,
          balconyExpansion: parsed.balcony_expansion,
          floorPrices: parsed.floor_prices,
        });
        await queryRunner.manager.save(detail);

        const units = parsed.unit_types.map((u) =>
          queryRunner.manager.create(UnitType, {
            announcementId,
            typeName: u.type_name,
            area: u.area,
            supplyCount: u.supply_count,
            price: u.price,
          }),
        );
        await queryRunner.manager.save(units);

        await queryRunner.manager.update(Announcement, announcementId, { status: 'done' });
        await queryRunner.commitTransaction();
      } catch (txErr) {
        await queryRunner.rollbackTransaction();
        throw txErr;
      } finally {
        await queryRunner.release();
      }

      this.logger.log(`분석 완료: ${announcementId}`);
    } catch (err) {
      // Plan SC: 분석 실패 시 status=failed + error_message 저장
      this.logger.error(`분석 실패 (id: ${announcementId}): ${err.message}`);
      await this.announcementRepo.update(announcementId, {
        status: 'failed',
        errorMessage: err.message,
      });
    }
  }

  private computeParsingConfidence(
    parsed: Pick<import('./ollama.service').ParsedAnnouncementDto, 'name' | 'location' | 'total_units' | 'price_min' | 'price_max' | 'apply_start_date' | 'apply_end_date'>
  ): 'high' | 'medium' | 'low' {
    const fields = [
      parsed.name,
      parsed.location,
      parsed.total_units,
      parsed.price_min,
      parsed.price_max,
      parsed.apply_start_date,
      parsed.apply_end_date,
    ];
    const successCount = fields.filter((f) => f !== null && f !== undefined).length;
    if (successCount >= 5) return 'high';
    if (successCount >= 3) return 'medium';
    return 'low';
  }

  // C4. 유사 단지 비교
  async findSimilar(
    announcementId: string,
    limit = 3,
  ): Promise<
    Array<{
      id: string;
      name: string | null;
      location: string | null;
      totalUnits: number | null;
      priceMin: number | null;
      priceMax: number | null;
      applyStartDate: string | null;
      similarity: 'location' | 'price' | 'size';
    }>
  > {
    // 기준 공고 조회
    const base = await this.announcementRepo.findOne({
      where: { id: announcementId },
      relations: ['detail'],
    });
    if (!base || !base.detail) {
      return [];
    }

    // bigint → number 변환 (TypeORM은 bigint를 string으로 반환)
    const location = base.detail.location;
    const priceMin = this.toNum(base.detail.priceMin);
    const priceMax = this.toNum(base.detail.priceMax);
    const totalUnits = this.toNum(base.detail.totalUnits);

    // 같은 시군구 추출 (예: "서울특별시 서초구 반포동 123" → "서울특별시 서초구")
    const getSigungu = (loc: string | null): string | null => {
      if (!loc) return null;
      const parts = loc.trim().split(/\s+/);
      if (parts.length >= 2) return `${parts[0]} ${parts[1]}`;
      return null;
    };
    const baseSigungu = getSigungu(location);

    const candidates = await this.announcementRepo
      .createQueryBuilder('a')
      .leftJoinAndSelect('a.detail', 'detail')
      .where('a.status = :status', { status: 'done' })
      .andWhere('a.id != :id', { id: announcementId })
      .take(100) // 풀스캔 방지: 최대 100건까지만 조회
      .getMany();

    const results: Array<{
      id: string;
      name: string | null;
      location: string | null;
      totalUnits: number | null;
      priceMin: number | null;
      priceMax: number | null;
      applyStartDate: string | null;
      similarity: 'location' | 'price' | 'size';
    }> = [];

    for (const candidate of candidates) {
      if (!candidate.detail) continue;

      const d = candidate.detail;
      const dPriceMin = this.toNum(d.priceMin);
      const dPriceMax = this.toNum(d.priceMax);
      const dTotalUnits = this.toNum(d.totalUnits);
      let matched: 'location' | 'price' | 'size' | null = null;

      // 1. 지역 유사 (같은 시군구)
      if (baseSigungu && getSigungu(d.location) === baseSigungu) {
        matched = 'location';
      }

      // 2. 가격 유사 (priceMin/Max ±30% 범위)
      if (!matched && priceMin != null && priceMax != null && dPriceMin != null && dPriceMax != null) {
        const baseAvg = (priceMin + priceMax) / 2;
        const candAvg = (dPriceMin + dPriceMax) / 2;
        if (baseAvg > 0 && Math.abs(candAvg - baseAvg) / baseAvg <= 0.3) {
          matched = 'price';
        }
      }

      // 3. 규모 유사 (totalUnits ±50%)
      if (!matched && totalUnits != null && totalUnits > 0 && dTotalUnits != null) {
        if (Math.abs(dTotalUnits - totalUnits) / totalUnits <= 0.5) {
          matched = 'size';
        }
      }

      if (matched) {
        results.push({
          id: candidate.id,
          name: d.name,
          location: d.location,
          totalUnits: dTotalUnits,
          priceMin: dPriceMin,
          priceMax: dPriceMax,
          applyStartDate: d.applyStartDate,
          similarity: matched,
        });
      }

      if (results.length >= limit) break;
    }

    return results.slice(0, limit);
  }

  // TypeORM bigint/decimal → number 변환 헬퍼 (bigint는 string으로 반환됨)
  private toNum(val: unknown): number | null {
    if (val === null || val === undefined) return null;
    const n = Number(val);
    return isNaN(n) ? null : n;
  }

  // Plan SC: GET API로 분석 결과 조회
  async findOne(id: string): Promise<AnnouncementResponseDto> {
    const announcement = await this.announcementRepo.findOne({
      where: { id },
      relations: ['detail', 'unitTypes'],
    });

    if (!announcement) {
      throw new NotFoundException('공고를 찾을 수 없습니다.');
    }

    return {
      id: announcement.id,
      status: announcement.status,
      originalFilename: announcement.originalFilename,
      createdAt: announcement.createdAt,
      // A-3 Fix: errorMessage는 failed 상태에서만 포함
      ...(announcement.status === 'failed' && { errorMessage: announcement.errorMessage }),
      detail: announcement.detail
        ? {
            name: announcement.detail.name,
            developer: announcement.detail.developer,
            location: announcement.detail.location,
            totalUnits: this.toNum(announcement.detail.totalUnits),
            priceMin: this.toNum(announcement.detail.priceMin),
            priceMax: this.toNum(announcement.detail.priceMax),
            applyStartDate: announcement.detail.applyStartDate,
            applyEndDate: announcement.detail.applyEndDate,
            moveInDate: announcement.detail.moveInDate,
            summaryText: announcement.detail.summaryText,
            structuredSummary: announcement.detail.structuredSummary,
            parsingConfidence: announcement.detail.parsingConfidence ?? null,
            winnerAnnounceDate: announcement.detail.winnerAnnounceDate,
            contractStartDate: announcement.detail.contractStartDate,
            contractEndDate: announcement.detail.contractEndDate,
            specialSupply: announcement.detail.specialSupply,
            transferRestriction: announcement.detail.transferRestriction ?? null,
            residenceRequirement: announcement.detail.residenceRequirement ?? null,
            incomeRequirement: announcement.detail.incomeRequirement ?? null,
            paymentSchedule: announcement.detail.paymentSchedule ?? null,
            constructorName: announcement.detail.constructorName ?? null,
            priceCapApplied: announcement.detail.priceCapApplied ?? null,
            balconyExpansion: announcement.detail.balconyExpansion ?? null,
            floorPrices: announcement.detail.floorPrices ?? null,
          }
        : null,
      unitTypes: (announcement.unitTypes ?? []).map((u) => ({
        typeName: u.typeName,
        area: this.toNum(u.area),
        supplyCount: this.toNum(u.supplyCount),
        price: this.toNum(u.price),
      })),
    };
  }
}
