export class ProfileResponseDto {
  id: string;
  userId: string;
  birthYear: number | null;
  married: boolean | null;
  dependents: number | null;
  hasHouse: boolean | null;
  region: string | null;
  homelessMonths: number | null;
  savingsMonths: number | null;
  monthlyIncome: number | null;
  netAssets: number | null;
  preferredRegion: string | null;
  preferredPriceMin: number | null;
  preferredPriceMax: number | null;
  preferredAreaMin: number | null;
  preferredAreaMax: number | null;
  updatedAt: Date;
}
