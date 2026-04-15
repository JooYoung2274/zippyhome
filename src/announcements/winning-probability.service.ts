import { Injectable, Logger } from '@nestjs/common';

export interface WinningProbabilityResult {
  generalProbability: number;
  scoreCutoffEstimate: number;
  recommendation: string;
  breakdown: {
    applicantsEstimate: number;
    yourRanking: string;
  };
}

interface SimulateParams {
  totalUnits: number;
  competitionRate: number | null;
  userScore: number;
  supplyType: 'public' | 'private';
  specialSupply?: Record<string, number>;
}

@Injectable()
export class WinningProbabilityService {
  private readonly logger = new Logger(WinningProbabilityService.name);

  /**
   * 경쟁률로 커트라인 가점 역산 (경험적 추정)
   * 경쟁률이 높을수록 커트라인 가점 상승
   */
  private estimateCutoff(competitionRate: number): number {
    if (competitionRate >= 100) return 72;
    if (competitionRate >= 50) return 65;
    if (competitionRate >= 20) return 58;
    if (competitionRate >= 10) return 50;
    if (competitionRate >= 5) return 43;
    return 35;
  }

  async simulate(params: SimulateParams): Promise<WinningProbabilityResult> {
    const { totalUnits, competitionRate, userScore, supplyType, specialSupply } = params;

    // 유효성 방어
    const safeRate = competitionRate != null && competitionRate > 0 ? competitionRate : 10;
    const applicantsEstimate = Math.round(totalUnits * safeRate);

    // 가점제 비율: public=100%, private=40% (85㎡ 이하 기준)
    const scoringRatio = supplyType === 'public' ? 1.0 : 0.4;
    const scoringUnits = Math.round(totalUnits * scoringRatio);
    const lotteryUnits = totalUnits - scoringUnits;

    // 예상 커트라인
    const cutoff = this.estimateCutoff(safeRate);

    // 당첨 확률 계산
    let generalProbability: number;
    if (scoringUnits > 0 && userScore >= cutoff) {
      // 가점제 통과 가능성 (가점이 높을수록 확률 증가)
      const scoreMargin = userScore - cutoff;
      const scoringProb = Math.min(0.9, 0.5 + scoreMargin * 0.02);
      const lotteryProb = lotteryUnits > 0 ? lotteryUnits / applicantsEstimate : 0;
      generalProbability = Math.round((scoringProb * scoringUnits / totalUnits + lotteryProb) * 1000) / 10;
    } else {
      // 추첨으로만 당첨 가능
      const lotteryProb = lotteryUnits > 0 ? (lotteryUnits / applicantsEstimate) * 100 : 0;
      generalProbability = Math.round(lotteryProb * 10) / 10;
    }
    generalProbability = Math.min(generalProbability, 99.9);

    // 상위 몇% 추정
    const rankingPercent = applicantsEstimate > 0
      ? Math.round((totalUnits / applicantsEstimate) * 100 * 10) / 10
      : 0;
    const yourRanking = `상위 ${Math.min(rankingPercent, 100)}%`;

    // 추천 문구
    let recommendation: string;
    const hasSpecialSupply = specialSupply && Object.keys(specialSupply).length > 0;
    if (generalProbability >= 30) {
      recommendation = '일반공급 도전';
    } else if (hasSpecialSupply && userScore < cutoff) {
      recommendation = '특별공급 추천';
    } else if (safeRate >= 30) {
      recommendation = '경쟁 치열';
    } else {
      recommendation = '일반공급 도전';
    }

    return {
      generalProbability,
      scoreCutoffEstimate: cutoff,
      recommendation,
      breakdown: {
        applicantsEstimate,
        yourRanking,
      },
    };
  }
}
