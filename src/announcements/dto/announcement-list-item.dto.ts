// 목록 조회용 경량 응답 DTO (상세 unitTypes 제외)
export class AnnouncementListItemDto {
  id: string;
  status: string;
  originalFilename: string;
  supplyType: 'public' | 'private' | null;
  createdAt: Date;
  // detail 요약 (done 상태일 때만 채워짐)
  name: string | null;
  location: string | null;
  totalUnits: number | null;
  applyStartDate: string | null;
  applyEndDate: string | null;
  priceMin: number | null;
  priceMax: number | null;
  summaryText: string | null;
}

export class AnnouncementListResponseDto {
  items: AnnouncementListItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
