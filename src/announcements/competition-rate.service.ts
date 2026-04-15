import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { CompetitionHistory } from './entities/competition-history.entity';

export interface HistoricalRatesResult {
  averageRate: number | null;
  minRate: number | null;
  maxRate: number | null;
  recentRates: Array<{ name: string; rate: number; year: number }>;
  sampleCount: number;
}

@Injectable()
export class CompetitionRateService {
  private readonly logger = new Logger(CompetitionRateService.name);

  constructor(
    @InjectRepository(CompetitionHistory)
    private readonly historyRepo: Repository<CompetitionHistory>,
  ) {}

  /**
   * 주소에서 시군구 추출
   * "서울특별시 서초구 반포동 123" → "서초구"
   */
  private extractSigungu(address: string): string | null {
    if (!address) return null;
    // 시군구: ~구, ~시, ~군 패턴 추출 (두 번째 토큰)
    const parts = address.trim().split(/\s+/);
    if (parts.length >= 2) return parts[1];
    return null;
  }

  /**
   * 유사 조건(지역, 면적±20%, 공급유형)의 과거 경쟁률 조회
   */
  async getHistoricalRates(
    region: string,
    area: number,
    supplyType: string,
  ): Promise<HistoricalRatesResult> {
    const sigungu = this.extractSigungu(region) ?? region;
    const areaMin = area * 0.8;
    const areaMax = area * 1.2;

    try {
      const rows = await this.historyRepo
        .createQueryBuilder('ch')
        .where('ch.region ILIKE :region', { region: `%${sigungu}%` })
        .andWhere('ch.area BETWEEN :areaMin AND :areaMax', { areaMin, areaMax })
        .andWhere('ch.supply_type = :supplyType', { supplyType })
        .orderBy('ch.deal_year', 'DESC')
        .take(20)
        .getMany();

      if (rows.length === 0) {
        return { averageRate: null, minRate: null, maxRate: null, recentRates: [], sampleCount: 0 };
      }

      const rates = rows.map((r) => Number(r.competitionRate));
      const sum = rates.reduce((a, b) => a + b, 0);
      const averageRate = Math.round((sum / rates.length) * 10) / 10;
      const minRate = Math.min(...rates);
      const maxRate = Math.max(...rates);

      const recentRates = rows.slice(0, 5).map((r) => ({
        name: r.name ?? r.region,
        rate: Number(r.competitionRate),
        year: r.dealYear,
      }));

      return { averageRate, minRate, maxRate, recentRates, sampleCount: rows.length };
    } catch (e) {
      this.logger.error(`과거 경쟁률 조회 오류: ${(e as Error).message}`);
      return { averageRate: null, minRate: null, maxRate: null, recentRates: [], sampleCount: 0 };
    }
  }
}
