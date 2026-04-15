// Design Ref: §4.2 — GET /announcements/:id Response
export class AnnouncementDetailResponseDto {
  name: string | null;
  developer: string | null;
  location: string | null;
  totalUnits: number | null;
  priceMin: number | null;
  priceMax: number | null;
  applyStartDate: string | null;
  applyEndDate: string | null;
  moveInDate: string | null;
  summaryText: string | null;
  structuredSummary: {
    keyAdvantages: string[];
    cautions: string[];
    winConditions: string;
    competitionLevel: '높음' | '보통' | '낮음';
    oneLiner: string;
  } | null;
  parsingConfidence: 'high' | 'medium' | 'low' | null;
  winnerAnnounceDate: string | null;
  contractStartDate: string | null;
  contractEndDate: string | null;
  specialSupply: Record<string, number> | null;
  transferRestriction: string | null;
  residenceRequirement: string | null;
  incomeRequirement: string | null;
  paymentSchedule: { deposit?: string; interim?: string; balance?: string } | null;
  constructorName: string | null;
  priceCapApplied: boolean | null;
  balconyExpansion: { available: boolean; cost?: string } | null;
  floorPrices: Array<{ floor: string; price: number }> | null;
}

export class UnitTypeResponseDto {
  typeName: string | null;
  area: number | null;
  supplyCount: number | null;
  price: number | null;
}

export class AnnouncementResponseDto {
  id: string;
  status: string;
  originalFilename: string;
  createdAt: Date;
  errorMessage?: string | null;
  detail: AnnouncementDetailResponseDto | null;
  unitTypes: UnitTypeResponseDto[];
}
