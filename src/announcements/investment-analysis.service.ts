import { Injectable, Logger } from '@nestjs/common';
import { NearbyInfraService, NearbyInfraResult } from './nearby-infra.service';
import { CompetitionRateService } from './competition-rate.service';
import { RealEstatePriceService } from './real-estate-price.service';

export interface InvestmentAnalysisResult {
  gapAnalysis: { verdict: string; gapPercent: number | null };
  infraScore: number;
  competitionEstimate: string;
  investmentScore: number;
  summary: string;
}

@Injectable()
export class InvestmentAnalysisService {
  private readonly logger = new Logger(InvestmentAnalysisService.name);

  constructor(
    private readonly realEstatePrice: RealEstatePriceService,
    private readonly nearbyInfra: NearbyInfraService,
    private readonly competitionRate: CompetitionRateService,
  ) {}

  /**
   * infraScore 계산 (0~100)
   * - 지하철 500m 이내 +30, 1km 이내 +20
   * - 학교 500m 이내 +15
   * - 병원 1km 이내 +10
   * - 마트 500m 이내 +10
   */
  private calcInfraScore(infra: NearbyInfraResult | null): number {
    if (!infra) return 0;
    let score = 0;

    const closestSubway = infra.subway[0]?.distance ?? Infinity;
    if (closestSubway <= 500) score += 30;
    else if (closestSubway <= 1000) score += 20;

    const closestSchool = infra.schools[0]?.distance ?? Infinity;
    if (closestSchool <= 500) score += 15;

    const closestHospital = infra.hospitals[0]?.distance ?? Infinity;
    if (closestHospital <= 1000) score += 10;

    const closestMart = infra.marts[0]?.distance ?? Infinity;
    if (closestMart <= 500) score += 10;

    return Math.min(score, 65); // 인프라 최대 65점 (나머지는 시세 비교)
  }

  /**
   * 시세 갭 기반 추가 점수 (0~35)
   */
  private calcGapScore(gapPercent: number | null): number {
    if (gapPercent === null) return 0;
    if (gapPercent <= -20) return 35;
    if (gapPercent <= -10) return 25;
    if (gapPercent <= -5) return 15;
    if (gapPercent <= 0) return 5;
    return 0;
  }

  /**
   * 경쟁 예상 수준 문자열
   */
  private estimateCompetition(
    averageRate: number | null,
    infraScore: number,
    gapPercent: number | null,
  ): string {
    if (averageRate !== null) {
      if (averageRate >= 30) return '높음';
      if (averageRate >= 10) return '보통';
      return '낮음';
    }
    // 데이터 없을 때 인프라 + 갭으로 추정
    const combined = infraScore + this.calcGapScore(gapPercent);
    if (combined >= 50) return '높음';
    if (combined >= 25) return '보통';
    return '낮음';
  }

  /**
   * 규칙 기반 한줄 요약 생성
   */
  private buildSummary(
    investmentScore: number,
    competitionEstimate: string,
    gapVerdict: string,
    infraScore: number,
  ): string {
    const parts: string[] = [];

    if (gapVerdict === '시세 대비 저렴') parts.push('시세 대비 저렴한 분양가');
    else if (gapVerdict === '시세 대비 비쌈') parts.push('시세 대비 높은 분양가');
    else parts.push('시세 수준 분양가');

    if (infraScore >= 45) parts.push('우수한 주변 인프라');
    else if (infraScore >= 25) parts.push('양호한 주변 인프라');
    else parts.push('인프라 확인 필요');

    parts.push(`예상 경쟁률 ${competitionEstimate}`);

    const scoreLabel =
      investmentScore >= 70 ? '투자 매력도 높음' :
      investmentScore >= 45 ? '투자 매력도 보통' : '투자 주의 필요';

    return `${parts.join(', ')}. ${scoreLabel} (종합 점수 ${investmentScore}/100).`;
  }

  async analyze(announcement: {
    location: string;
    priceMin: number;
    priceMax: number;
    totalUnits: number;
    area: number;
    supplyType: string;
  }): Promise<InvestmentAnalysisResult | null> {
    try {
      const [gapResult, infraResult, competitionResult] = await Promise.all([
        this.realEstatePrice.analyzeGap(
          announcement.location,
          announcement.priceMin,
          announcement.priceMax,
          announcement.area,
        ),
        this.nearbyInfra.getInfra(announcement.location),
        this.competitionRate.getHistoricalRates(
          announcement.location,
          announcement.area,
          announcement.supplyType,
        ),
      ]);

      const infraScore = this.calcInfraScore(infraResult);
      const gapScore = this.calcGapScore(gapResult.gapPercent);
      const investmentScore = Math.min(infraScore + gapScore, 100);
      const competitionEstimate = this.estimateCompetition(
        competitionResult.averageRate,
        infraScore,
        gapResult.gapPercent,
      );

      const summary = this.buildSummary(
        investmentScore,
        competitionEstimate,
        gapResult.verdict,
        infraScore,
      );

      return {
        gapAnalysis: { verdict: gapResult.verdict, gapPercent: gapResult.gapPercent },
        infraScore,
        competitionEstimate,
        investmentScore,
        summary,
      };
    } catch (e) {
      this.logger.error(`투자 가치 분석 오류: ${(e as Error).message}`);
      return null;
    }
  }
}
