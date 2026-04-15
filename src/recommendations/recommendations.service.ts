import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import axios from 'axios';
import { RecommendationScore, ScoreGrade } from './entities/recommendation-score.entity';
import { Announcement } from '../announcements/entities/announcement.entity';
import { UserProfile } from '../users/entities/user-profile.entity';
import {
  RecommendationListResponseDto,
  RecommendationItemDto,
  RecommendationDetailDto,
  CompareResponseDto,
  CompareItemDto,
  ChatResponseDto,
} from './dto/recommendation-response.dto';

interface ScoreBreakdown {
  qualificationScore: number;
  homelessScore: number;
  savingsScore: number;
  dependentsScore: number;
  regionScore: number;
  priceMatchScore: number;
  areaMatchScore: number;
  incomeScore: number;
  assetScore: number;
}

@Injectable()
export class RecommendationsService {
  private readonly logger = new Logger(RecommendationsService.name);
  private readonly ollamaUrl: string;
  private readonly ollamaModel: string;

  constructor(
    @InjectRepository(RecommendationScore)
    private readonly scoreRepo: Repository<RecommendationScore>,
    @InjectRepository(Announcement)
    private readonly announcementRepo: Repository<Announcement>,
    @InjectRepository(UserProfile)
    private readonly profileRepo: Repository<UserProfile>,
    private readonly config: ConfigService,
  ) {
    this.ollamaUrl = config.get<string>('OLLAMA_BASE_URL', 'http://localhost:11434');
    this.ollamaModel = config.get<string>('OLLAMA_MODEL', 'qwen2.5:7b');
  }

  async getRecommendations(userId: string): Promise<RecommendationListResponseDto> {
    const profile = await this.profileRepo.findOne({ where: { userId } });
    const profileComplete = this.isProfileComplete(profile);

    // 분석 완료된 공고만 대상
    const announcements = await this.announcementRepo.find({
      where: { status: 'done' },
      relations: ['detail', 'unitTypes'],
    });

    const specialSupply = this.checkSpecialSupply(profile);

    const items: RecommendationItemDto[] = announcements.map((a) => {
      const { total, breakdown } = this.calculate(profile, a);
      const grade = this.toGrade(total);
      const reason = this.buildReason(breakdown, profile, a);
      const { eligibility, eligibilityReason } = this.checkEligibility(profile, a);

      return {
        announcementId: a.id,
        score: total,
        grade,
        reason,
        eligibility,
        eligibilityReason,
        name: a.detail?.name ?? null,
        location: a.detail?.location ?? null,
        applyStartDate: a.detail?.applyStartDate ?? null,
        applyEndDate: a.detail?.applyEndDate ?? null,
        totalUnits: a.detail?.totalUnits ?? null,
        priceMin: a.detail?.priceMin ?? null,
        priceMax: a.detail?.priceMax ?? null,
        supplyType: a.supplyType,
        specialSupply,
      };
    });

    // 점수 내림차순 정렬
    items.sort((a, b) => b.score - a.score);

    // 비동기로 점수 캐싱 (fire-and-forget)
    this.cacheScores(userId, items).catch(() => {});

    return { items, profileComplete };
  }

  async getRecommendationDetail(
    userId: string,
    announcementId: string,
  ): Promise<RecommendationDetailDto> {
    const profile = await this.profileRepo.findOne({ where: { userId } });
    const announcement = await this.announcementRepo.findOne({
      where: { id: announcementId },
      relations: ['detail', 'unitTypes'],
    });

    if (!announcement) throw new NotFoundException('공고를 찾을 수 없습니다.');

    const { total, breakdown } = this.calculate(profile, announcement);
    const grade = this.toGrade(total);
    const reason = this.buildReason(breakdown, profile, announcement);

    return { announcementId, score: total, grade, reason, breakdown };
  }

  // ── 점수 계산 로직 ───────────────────────────────────────────

  private calculate(
    profile: UserProfile | null,
    announcement: Announcement | null,
  ): { total: number; breakdown: ScoreBreakdown } {
    const b: ScoreBreakdown = {
      qualificationScore: 0,
      homelessScore: 0,
      savingsScore: 0,
      dependentsScore: 0,
      regionScore: 0,
      priceMatchScore: 0,
      areaMatchScore: 0,
      incomeScore: 0,
      assetScore: 0,
    };

    if (!profile || !announcement) return { total: 0, breakdown: b };

    // 1. 자격 충족 (25점) — 무주택자 여부가 핵심
    if (profile.hasHouse === false) {
      b.qualificationScore = 25;
    } else if (profile.hasHouse === null) {
      b.qualificationScore = 12;
    }

    // 2. 무주택 기간 (12점) — 최대 60개월 기준
    if (profile.homelessMonths !== null) {
      b.homelessScore = Math.min(12, Math.floor((profile.homelessMonths / 60) * 12));
    }

    // 3. 청약통장 가입 기간 (12점) — 최대 24개월 기준
    if (profile.savingsMonths !== null) {
      b.savingsScore = Math.min(12, Math.floor((profile.savingsMonths / 24) * 12));
    }

    // 4. 부양가족 수 (8점) — 4인 이상 만점
    if (profile.dependents !== null) {
      b.dependentsScore = Math.min(8, profile.dependents * 2);
    }

    // 5. 지역 우선 (8점) — 거주지 = 공고 지역 포함 여부
    const announcementLocation = announcement.detail?.location ?? '';
    if (
      profile.region &&
      announcementLocation &&
      announcementLocation.includes(profile.region)
    ) {
      b.regionScore = 8;
    }

    // 6. 가격 매칭 (10점) — 유저 예산 범위 내 공고인지
    // preferredPriceMax는 만원 단위 (50000 = 5억원), priceMax는 원 단위
    const priceMax = Number(announcement.detail?.priceMax) || 0;
    const userBudgetWon = (Number(profile.preferredPriceMax) || 0) * 10000;
    if (userBudgetWon > 0 && priceMax > 0) {
      if (priceMax <= userBudgetWon) {
        b.priceMatchScore = 10; // 예산 내
      } else if (priceMax <= userBudgetWon * 1.2) {
        b.priceMatchScore = 5; // 예산 20% 초과 이내
      }
    }

    // 7. 면적 매칭 (10점) — 선호 면적 범위 내 공고인지
    const unitTypes = announcement.unitTypes ?? [];
    if (unitTypes.length > 0 && (profile.preferredAreaMin || profile.preferredAreaMax)) {
      const areas = unitTypes.map((u) => u.area).filter((a): a is number => a !== null);
      const hasMatch = areas.some((a) => {
        const minOk = !profile.preferredAreaMin || a >= profile.preferredAreaMin;
        const maxOk = !profile.preferredAreaMax || a <= profile.preferredAreaMax;
        return minOk && maxOk;
      });
      b.areaMatchScore = hasMatch ? 10 : 0;
    }

    // 8. 소득 기준 충족 (8점)
    if (profile.monthlyIncome !== null) {
      const income = Number(profile.monthlyIncome);
      if (income <= 6000000) {
        b.incomeScore = 8;
      } else if (income <= 7800000) {
        b.incomeScore = 5;
      } else {
        b.incomeScore = 2;
      }
    }

    // 9. 자산 기준 충족 (7점)
    if (profile.netAssets !== null) {
      const assets = Number(profile.netAssets);
      if (assets <= 361000000) {
        b.assetScore = 7;
      } else if (assets <= 469300000) {
        b.assetScore = 4;
      } else {
        b.assetScore = 1;
      }
    }

    const total = Object.values(b).reduce((sum, v) => sum + v, 0);
    return { total, breakdown: b };
  }

  private toGrade(score: number): ScoreGrade {
    if (score >= 70) return 'high';
    if (score >= 40) return 'medium';
    return 'low';
  }

  private buildReason(
    b: ScoreBreakdown,
    profile: UserProfile | null,
    announcement: Announcement | null,
  ): string {
    const parts: string[] = [];
    if (b.qualificationScore >= 25) parts.push('무주택자 자격 충족');
    if (b.homelessScore >= 10) parts.push(`무주택 ${profile?.homelessMonths}개월`);
    if (b.savingsScore >= 10) parts.push(`청약통장 ${profile?.savingsMonths}개월`);
    if (b.dependentsScore >= 6) parts.push(`부양가족 ${profile?.dependents}명`);
    if (b.regionScore > 0) parts.push(`${profile?.region} 지역 우선`);
    if (b.priceMatchScore >= 10) parts.push('예산 범위 내');
    if (b.areaMatchScore >= 10) parts.push('선호 면적 매칭');
    if (b.incomeScore >= 8) parts.push('소득 기준 충족');
    if (b.assetScore >= 7) parts.push('자산 기준 충족');
    return parts.length ? parts.join(' · ') : '기본 조건 검토 필요';
  }

  // ── AI 분석: 유저 프로필 + 공고 rawText 기반 개인화 당첨 분석 ──
  async getAiAnalysis(userId: string, announcementId: string): Promise<{ analysis: string; score: number }> {
    const profile = await this.profileRepo.findOne({ where: { userId } });
    const announcement = await this.announcementRepo.findOne({
      where: { id: announcementId },
      relations: ['detail', 'unitTypes'],
    });

    if (!profile || !announcement) {
      return { analysis: '프로필 또는 공고 정보가 없습니다.', score: 0 };
    }

    const { total, breakdown } = this.calculate(profile, announcement);

    const profileSummary = [
      `출생연도: ${profile.birthYear ?? '미입력'}`,
      `결혼여부: ${profile.married === true ? '기혼' : profile.married === false ? '미혼' : '미입력'}`,
      `부양가족: ${profile.dependents ?? '미입력'}명`,
      `주택소유: ${profile.hasHouse === false ? '무주택' : profile.hasHouse === true ? '유주택' : '미입력'}`,
      `무주택기간: ${profile.homelessMonths ?? '미입력'}개월`,
      `청약통장: ${profile.savingsMonths ?? '미입력'}개월`,
      `거주지역: ${profile.region ?? '미입력'}`,
      `월소득: ${profile.monthlyIncome ? `${Math.round(Number(profile.monthlyIncome) / 10000)}만원` : '미입력'}`,
      `순자산: ${profile.netAssets ? `${Math.round(Number(profile.netAssets) / 100000000)}억원` : '미입력'}`,
      `선호지역: ${profile.preferredRegion ?? '미입력'}`,
      `예산: ${profile.preferredPriceMax ? `~${Math.round(Number(profile.preferredPriceMax) / 10000)}억원` : '미입력'}`,
    ].join('\n');

    // rawText에서 청약 자격 관련 섹션 추출
    const rawText = announcement.rawText ?? '';
    const qualKeywords = ['자격요건', '청약자격', '1순위', '가점', '무주택', '소득기준', '특별공급', '당첨자 선정'];
    const sections: string[] = [];
    for (const kw of qualKeywords) {
      const idx = rawText.indexOf(kw);
      if (idx >= 0 && sections.length < 3) {
        sections.push(rawText.slice(idx, idx + 400));
      }
    }
    const qualText = sections.join('\n---\n').slice(0, 2500);

    const prompt = `당신은 한국 청약 당첨 확률 분석 전문가입니다.

## 유저 프로필
${profileSummary}

## 데이터 기반 점수: ${total}점/100점
- 자격충족: ${breakdown.qualificationScore}/25
- 무주택기간: ${breakdown.homelessScore}/12
- 청약통장: ${breakdown.savingsScore}/12
- 부양가족: ${breakdown.dependentsScore}/8
- 지역우선: ${breakdown.regionScore}/8
- 가격매칭: ${breakdown.priceMatchScore}/10
- 면적매칭: ${breakdown.areaMatchScore}/10
- 소득기준: ${breakdown.incomeScore}/8
- 자산기준: ${breakdown.assetScore}/7

## 공고 정보
- 단지명: ${announcement.detail?.name ?? '미상'}
- 위치: ${announcement.detail?.location ?? '미상'}
- 총세대수: ${announcement.detail?.totalUnits ?? '미상'}
- 분양가: ${announcement.detail?.priceMin ?? '?'} ~ ${announcement.detail?.priceMax ?? '?'}

## 공고 원문 (청약자격 관련)
${qualText}

## 분석 요청
위 정보를 종합하여 다음을 한국어로 분석하세요 (5-8문장):

1. 이 유저가 이 공고에 당첨될 확률이 높은지/낮은지 종합 판단
2. 가점제 vs 추첨제 중 어떤 방식이 유리한지
3. 특별공급(신혼부부/다자녀/생애최초 등) 자격이 되는지
4. 소득/자산 기준 충족 여부 (원문에 기준이 있는 경우)
5. 당첨 확률을 높이기 위한 구체적 조언

마크다운 없이 순수 텍스트로 작성하세요.`;

    try {
      const response = await axios.post(
        `${this.ollamaUrl}/api/generate`,
        { model: this.ollamaModel, prompt, stream: false },
        { timeout: 120000 },
      );
      const analysis = (response.data?.response ?? '').trim();
      this.logger.log(`AI 분석 완료: ${announcementId} for user ${userId}`);
      return { analysis: analysis || '분석 결과를 생성하지 못했습니다.', score: total };
    } catch (err) {
      this.logger.error(`AI 분석 실패: ${err.message}`);
      return { analysis: 'AI 분석 서비스에 연결할 수 없습니다.', score: total };
    }
  }

  private checkSpecialSupply(
    profile: UserProfile | null,
  ): Array<{ type: string; label: string; eligible: boolean; reason: string }> {
    const results: Array<{ type: string; label: string; eligible: boolean; reason: string }> = [];

    // 신혼부부
    if (profile?.married === null || profile?.married === undefined) {
      results.push({ type: 'newlywed', label: '신혼부부', eligible: false, reason: '결혼 여부 정보를 입력해주세요' });
    } else if (profile.married !== true) {
      results.push({ type: 'newlywed', label: '신혼부부', eligible: false, reason: '기혼자만 신청 가능합니다' });
    } else if (profile.isNewlyMarried === null || profile.isNewlyMarried === undefined) {
      results.push({ type: 'newlywed', label: '신혼부부', eligible: false, reason: '혼인 7년 이내 여부 정보를 입력해주세요' });
    } else if (profile.hasHouse === null || profile.hasHouse === undefined) {
      results.push({ type: 'newlywed', label: '신혼부부', eligible: false, reason: '주택 소유 여부 정보를 입력해주세요' });
    } else if (profile.married === true && profile.isNewlyMarried === true && profile.hasHouse === false) {
      results.push({ type: 'newlywed', label: '신혼부부', eligible: true, reason: '기혼·혼인 7년 이내·무주택 조건 충족' });
    } else {
      const reasons: string[] = [];
      if (!profile.isNewlyMarried) reasons.push('혼인 7년 초과');
      if (profile.hasHouse) reasons.push('유주택자');
      results.push({ type: 'newlywed', label: '신혼부부', eligible: false, reason: reasons.join(', ') });
    }

    // 다자녀가구
    if (profile?.childCount === null || profile?.childCount === undefined) {
      results.push({ type: 'multiChild', label: '다자녀가구', eligible: false, reason: '자녀 수 정보를 입력해주세요' });
    } else if (profile.hasHouse === null || profile.hasHouse === undefined) {
      results.push({ type: 'multiChild', label: '다자녀가구', eligible: false, reason: '주택 소유 여부 정보를 입력해주세요' });
    } else if (profile.childCount >= 2 && profile.hasHouse === false) {
      const note = profile.childCount >= 3 ? ' (우선공급 대상)' : '';
      results.push({ type: 'multiChild', label: '다자녀가구', eligible: true, reason: `미성년 자녀 ${profile.childCount}명·무주택 조건 충족${note}` });
    } else {
      const reasons: string[] = [];
      if (profile.childCount < 2) reasons.push(`미성년 자녀 ${profile.childCount}명 (2명 이상 필요)`);
      if (profile.hasHouse) reasons.push('유주택자');
      results.push({ type: 'multiChild', label: '다자녀가구', eligible: false, reason: reasons.join(', ') });
    }

    // 생애최초
    if (profile?.isFirstTimeHomeBuyer === null || profile?.isFirstTimeHomeBuyer === undefined) {
      results.push({ type: 'firstTime', label: '생애최초', eligible: false, reason: '생애최초 주택구입 여부 정보를 입력해주세요' });
    } else if (profile.hasHouse === null || profile.hasHouse === undefined) {
      results.push({ type: 'firstTime', label: '생애최초', eligible: false, reason: '주택 소유 여부 정보를 입력해주세요' });
    } else if (profile.monthlyIncome === null || profile.monthlyIncome === undefined) {
      results.push({ type: 'firstTime', label: '생애최초', eligible: false, reason: '월 소득 정보를 입력해주세요' });
    } else if (profile.isFirstTimeHomeBuyer === true && profile.hasHouse === false && profile.monthlyIncome != null) {
      results.push({ type: 'firstTime', label: '생애최초', eligible: true, reason: '생애최초·무주택·소득 정보 확인 완료' });
    } else {
      const reasons: string[] = [];
      if (!profile.isFirstTimeHomeBuyer) reasons.push('생애최초 주택구입 대상 아님');
      if (profile.hasHouse) reasons.push('유주택자');
      results.push({ type: 'firstTime', label: '생애최초', eligible: false, reason: reasons.join(', ') });
    }

    // 기관추천
    if (profile?.hasHouse === null || profile?.hasHouse === undefined) {
      results.push({ type: 'institutional', label: '기관추천', eligible: false, reason: '주택 소유 여부 정보를 입력해주세요' });
    } else if (profile.hasHouse === false) {
      results.push({ type: 'institutional', label: '기관추천', eligible: true, reason: '무주택 조건 충족 (세부 기관 자격은 별도 확인 필요)' });
    } else {
      results.push({ type: 'institutional', label: '기관추천', eligible: false, reason: '유주택자는 기관추천 대상이 아닙니다' });
    }

    return results;
  }

  private checkEligibility(
    profile: UserProfile | null,
    announcement: Announcement | null,
  ): { eligibility: 'eligible' | 'ineligible' | 'partial'; eligibilityReason: string } {
    // 프로필 미입력
    if (!profile || profile.hasHouse === null || profile.savingsMonths === null) {
      return { eligibility: 'partial', eligibilityReason: '프로필을 완성해주세요' };
    }

    // 부적격: 유주택자
    if (profile.hasHouse === true) {
      return { eligibility: 'ineligible', eligibilityReason: '유주택자는 청약 자격이 없습니다' };
    }

    // 부적격: 청약통장 1년 미만
    if (profile.savingsMonths < 12) {
      return { eligibility: 'ineligible', eligibilityReason: '청약통장 가입 기간이 12개월 미만입니다' };
    }

    // 적격 조건 확인: 무주택 + 통장 12개월 이상 + 지역 일치
    const announcementLocation = announcement?.detail?.location ?? '';
    const regionMatch =
      profile.region && announcementLocation && announcementLocation.includes(profile.region);

    if (regionMatch) {
      return { eligibility: 'eligible', eligibilityReason: '무주택·청약통장·지역 조건 모두 충족' };
    }

    // 조건부: 지역 불일치 또는 지역 미입력
    if (!profile.region) {
      return { eligibility: 'partial', eligibilityReason: '거주 지역을 입력해주세요' };
    }

    return { eligibility: 'partial', eligibilityReason: '거주 지역이 공고 지역과 일치하지 않습니다' };
  }

  private isProfileComplete(profile: UserProfile | null): boolean {
    if (!profile) return false;
    return (
      profile.hasHouse !== null &&
      profile.homelessMonths !== null &&
      profile.savingsMonths !== null
    );
  }

  async chat(
    userId: string,
    question: string,
    announcementId?: string,
  ): Promise<ChatResponseDto> {
    if (!question || question.trim() === '') {
      throw new BadRequestException('질문을 입력해주세요.');
    }

    const profile = await this.profileRepo.findOne({ where: { userId } });

    const profileSummary = profile
      ? [
          `무주택: ${profile.hasHouse === false ? '예' : profile.hasHouse === true ? '아니오' : '미입력'}`,
          `무주택기간: ${profile.homelessMonths ?? '미입력'}개월`,
          `청약통장: ${profile.savingsMonths ?? '미입력'}개월`,
          `부양가족: ${profile.dependents ?? '미입력'}명`,
          `거주지역: ${profile.region ?? '미입력'}`,
          `월소득: ${profile.monthlyIncome ? `${Math.round(Number(profile.monthlyIncome) / 10000)}만원` : '미입력'}`,
          `순자산: ${profile.netAssets ? `${Math.round(Number(profile.netAssets) / 100000000)}억원` : '미입력'}`,
          `결혼여부: ${profile.married === true ? '기혼' : profile.married === false ? '미혼' : '미입력'}`,
        ].join(', ')
      : '프로필 정보 없음';

    let announcementContext = '';
    if (announcementId) {
      const announcement = await this.announcementRepo.findOne({
        where: { id: announcementId },
        relations: ['detail'],
      });
      if (announcement?.detail) {
        announcementContext = `
## 현재 보고 있는 공고
- 단지명: ${announcement.detail.name ?? '미상'}
- 위치: ${announcement.detail.location ?? '미상'}
- 세대수: ${announcement.detail.totalUnits ?? '미상'}
- 분양가: ${announcement.detail.priceMin ?? '?'} ~ ${announcement.detail.priceMax ?? '?'}원
- 청약 기간: ${announcement.detail.applyStartDate ?? '?'} ~ ${announcement.detail.applyEndDate ?? '?'}`;
      }
    }

    const prompt = `당신은 한국 주택청약 전문 상담사입니다.

## 유저 프로필
${profileSummary}
${announcementContext}

## 질문
${question}

## 답변 규칙
- 자기소개 없이 바로 답변만 작성
- 2-3문장 이내로 짧게 답변
- 핵심 정보만 bullet point(•)로 구조화
- 수치/조건은 명확하게 명시
- 한국어, 마크다운 헤더(#) 금지`;


    try {
      const response = await axios.post(
        `${this.ollamaUrl}/api/generate`,
        { model: this.ollamaModel, prompt, stream: false },
        { timeout: 120000 },
      );
      const answer = (response.data?.response ?? '').trim();
      this.logger.log(`챗봇 응답 완료: user=${userId}`);
      return { answer: answer || '답변을 생성하지 못했습니다.' };
    } catch (err) {
      this.logger.error(`챗봇 응답 실패: ${err.message}`);
      return { answer: 'AI 서비스에 연결할 수 없습니다. 잠시 후 다시 시도해주세요.' };
    }
  }

  async compareAnnouncements(
    userId: string,
    announcementIds: string[],
  ): Promise<CompareResponseDto> {
    if (!Array.isArray(announcementIds) || announcementIds.length < 2) {
      throw new BadRequestException('비교할 공고를 2개 이상 선택해주세요.');
    }

    const profile = await this.profileRepo.findOne({ where: { userId } });

    const announcements = await Promise.all(
      announcementIds.map((id) =>
        this.announcementRepo.findOne({
          where: { id, status: 'done' },
          relations: ['detail', 'unitTypes'],
        }),
      ),
    );

    const valid = announcements.filter((a): a is NonNullable<typeof a> => a !== null);

    const items: CompareItemDto[] = valid.map((a) => {
      const { total, breakdown } = this.calculate(profile, a);
      const grade = this.toGrade(total);
      const reason = this.buildReason(breakdown, profile, a);
      const areas = (a.unitTypes ?? [])
        .map((u) => (u.area ? `${u.area}㎡` : null))
        .filter((s): s is string => s !== null);

      return {
        announcementId: a.id,
        name: a.detail?.name ?? null,
        location: a.detail?.location ?? null,
        totalUnits: a.detail?.totalUnits ?? null,
        priceMin: a.detail?.priceMin ?? null,
        priceMax: a.detail?.priceMax ?? null,
        applyStartDate: a.detail?.applyStartDate ?? null,
        applyEndDate: a.detail?.applyEndDate ?? null,
        areas,
        score: total,
        grade,
        reason,
      };
    });

    // AI 비교 분석
    let aiAnalysis: string | null = null;
    if (profile && valid.length >= 2) {
      try {
        aiAnalysis = await this.generateCompareAnalysis(profile, items);
      } catch (err) {
        this.logger.warn(`AI 비교 분석 실패: ${err.message}`);
      }
    }

    return { items, aiAnalysis };
  }

  private async generateCompareAnalysis(
    profile: UserProfile,
    items: Array<{ announcementId: string; name: string | null; location: string | null; score: number; grade: string; reason: string | null; priceMin: number | null; priceMax: number | null; totalUnits: number | null; areas: string[] }>,
  ): Promise<string> {
    const profileSummary = [
      `무주택: ${profile.hasHouse === false ? '예' : profile.hasHouse === true ? '아니오' : '미입력'}`,
      `무주택기간: ${profile.homelessMonths ?? '미입력'}개월`,
      `청약통장: ${profile.savingsMonths ?? '미입력'}개월`,
      `부양가족: ${profile.dependents ?? '미입력'}명`,
      `거주지역: ${profile.region ?? '미입력'}`,
      `월소득: ${profile.monthlyIncome ? `${Math.round(Number(profile.monthlyIncome) / 10000)}만원` : '미입력'}`,
      `순자산: ${profile.netAssets ? `${Math.round(Number(profile.netAssets) / 100000000)}억원` : '미입력'}`,
    ].join(', ');

    const announcementSummaries = items
      .map(
        (item, i) =>
          `[공고${i + 1}] ${item.name ?? '미상'} | 위치: ${item.location ?? '미상'} | 세대수: ${item.totalUnits ?? '?'} | 내 점수: ${item.score}점(${item.grade}) | 이유: ${item.reason ?? '-'}`,
      )
      .join('\n');

    const prompt = `당신은 한국 청약 전문 분석가입니다.

## 유저 프로필
${profileSummary}

## 비교 공고 목록
${announcementSummaries}

## 분석 요청
위 유저 조건 기준으로 이 ${items.length}개 공고를 비교 분석하세요 (4-6문장):
1. 어떤 공고에 당첨될 확률이 가장 높은지 판단하고 이유를 설명
2. 각 공고의 장단점을 유저 조건과 연결하여 설명
3. 최종 추천 순위와 전략적 조언

마크다운 없이 순수 텍스트로 작성하세요.`;

    const response = await axios.post(
      `${this.ollamaUrl}/api/generate`,
      { model: this.ollamaModel, prompt, stream: false },
      { timeout: 120000 },
    );
    return (response.data?.response ?? '').trim() || 'AI 분석 결과를 생성하지 못했습니다.';
  }

  private async cacheScores(userId: string, items: RecommendationItemDto[]): Promise<void> {
    for (const item of items) {
      await this.scoreRepo.upsert(
        {
          userId,
          announcementId: item.announcementId,
          score: item.score,
          grade: item.grade,
          reason: item.reason,
        },
        ['userId', 'announcementId'],
      );
    }
  }
}
