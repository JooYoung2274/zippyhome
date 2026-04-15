export class RecommendationItemDto {
  announcementId: string;
  score: number;
  grade: 'high' | 'medium' | 'low';
  reason: string | null;
  // 적격 판정
  eligibility: 'eligible' | 'ineligible' | 'partial';
  eligibilityReason: string | null;
  // 공고 요약
  name: string | null;
  location: string | null;
  applyStartDate: string | null;
  applyEndDate: string | null;
  totalUnits: number | null;
  priceMin: number | null;
  priceMax: number | null;
  supplyType: 'public' | 'private' | null;
  // 특별공급 자격 판정
  specialSupply: Array<{
    type: string;
    label: string;
    eligible: boolean;
    reason: string;
  }>;
}

export class RecommendationListResponseDto {
  items: RecommendationItemDto[];
  profileComplete: boolean;   // 프로필 미완성 시 안내용
}

export class RecommendationDetailDto {
  announcementId: string;
  score: number;
  grade: 'high' | 'medium' | 'low';
  reason: string | null;
  breakdown: {
    qualificationScore: number;   // 자격 충족 (25점)
    homelessScore: number;        // 무주택 기간 (12점)
    savingsScore: number;         // 청약통장 기간 (12점)
    dependentsScore: number;      // 부양가족 (8점)
    regionScore: number;          // 지역 우선 (8점)
    priceMatchScore: number;      // 가격 매칭 (10점)
    areaMatchScore: number;       // 면적 매칭 (10점)
    incomeScore: number;          // 소득 기준 (8점)
    assetScore: number;           // 자산 기준 (7점)
  };
}

export class AiAnalysisResponseDto {
  analysis: string;  // AI 기반 개인화 당첨 분석 텍스트
  score: number;     // 데이터 기반 점수
}

export class CompareItemDto {
  announcementId: string;
  name: string | null;
  location: string | null;
  totalUnits: number | null;
  priceMin: number | null;
  priceMax: number | null;
  applyStartDate: string | null;
  applyEndDate: string | null;
  areas: string[];
  score: number;
  grade: 'high' | 'medium' | 'low';
  reason: string | null;
}

export class CompareResponseDto {
  items: CompareItemDto[];
  aiAnalysis: string | null;
}

export class ChatResponseDto {
  answer: string;
}
