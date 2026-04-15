import { IsOptional, IsIn, IsString } from 'class-validator';

export class UpdateAnnouncementDto {
  @IsOptional()
  @IsIn(['public', 'private'])
  supplyType?: 'public' | 'private';

  @IsOptional()
  @IsString()
  originalFilename?: string;
}
