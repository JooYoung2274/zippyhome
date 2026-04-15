import {
  IsOptional,
  IsInt,
  IsBoolean,
  IsString,
  Min,
  Max,
} from 'class-validator';

export class UpdateProfileDto {
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2010)
  birthYear?: number;

  @IsOptional()
  @IsBoolean()
  married?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  dependents?: number;

  @IsOptional()
  @IsBoolean()
  hasHouse?: boolean;

  @IsOptional()
  @IsString()
  region?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  homelessMonths?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  savingsMonths?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyIncome?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  netAssets?: number;

  @IsOptional()
  @IsString()
  preferredRegion?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  preferredPriceMin?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  preferredPriceMax?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  preferredAreaMin?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  preferredAreaMax?: number;
}
