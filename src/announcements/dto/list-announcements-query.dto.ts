import { IsOptional, IsIn, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class ListAnnouncementsQueryDto {
  // 키워드 검색 (공고명, 위치)
  @IsOptional()
  keyword?: string;

  // 공급 유형 필터
  @IsOptional()
  @IsIn(['public', 'private'])
  supplyType?: 'public' | 'private';

  // 분석 상태 필터
  @IsOptional()
  @IsIn(['pending', 'processing', 'done', 'failed'])
  status?: 'pending' | 'processing' | 'done' | 'failed';

  // 정렬 기준
  @IsOptional()
  @IsIn(['date_desc', 'date_asc', 'name_asc'])
  sort?: 'date_desc' | 'date_asc' | 'name_asc';

  // 페이지네이션
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
