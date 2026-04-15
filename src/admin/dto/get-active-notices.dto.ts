import { IsOptional, IsIn, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class GetActiveNoticesDto {
  @IsOptional()
  @IsIn(['service', 'update', 'event', 'urgent'])
  category?: 'service' | 'update' | 'event' | 'urgent';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 10;
}
