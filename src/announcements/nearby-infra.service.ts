import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';

export interface NearbyInfraResult {
  subway: Array<{ name: string; distance: number }>;
  schools: Array<{ name: string; type: string; distance: number }>;
  hospitals: Array<{ name: string; distance: number }>;
  marts: Array<{ name: string; distance: number }>;
}

interface KakaoPlace {
  place_name: string;
  category_name: string;
  distance: string;
}

interface KakaoAddressDocument {
  x: string;
  y: string;
}

@Injectable()
export class NearbyInfraService {
  private readonly logger = new Logger(NearbyInfraService.name);
  private readonly KAKAO_API_BASE = 'https://dapi.kakao.com/v2/local';

  constructor(private readonly config: ConfigService) {}

  private getApiKey(): string | null {
    return this.config.get<string>('KAKAO_REST_API_KEY') ?? null;
  }

  private kakaoGet(url: string, apiKey: string): Promise<any> {
    return new Promise((resolve) => {
      const req = https.get(
        url,
        { headers: { Authorization: `KakaoAK ${apiKey}` } },
        (res) => {
          let data = '';
          res.on('data', (chunk: Buffer) => {
            data += chunk.toString();
          });
          res.on('end', () => {
            try {
              resolve(JSON.parse(data));
            } catch (e) {
              this.logger.warn(`Kakao API JSON 파싱 오류: ${(e as Error).message}`);
              resolve(null);
            }
          });
        },
      );
      req.on('error', (e) => {
        this.logger.warn(`Kakao API 요청 오류: ${e.message}`);
        resolve(null);
      });
      req.setTimeout(8000, () => {
        req.destroy();
        this.logger.warn('Kakao API 타임아웃');
        resolve(null);
      });
    });
  }

  private async addressToCoords(
    address: string,
    apiKey: string,
  ): Promise<{ x: string; y: string } | null> {
    const encoded = encodeURIComponent(address);
    const url = `${this.KAKAO_API_BASE}/search/address.json?query=${encoded}`;
    const result = await this.kakaoGet(url, apiKey);
    if (!result || !result.documents?.length) return null;
    const doc: KakaoAddressDocument = result.documents[0];
    return { x: doc.x, y: doc.y };
  }

  private async searchCategory(
    categoryGroupCode: string,
    x: string,
    y: string,
    radius: number,
    apiKey: string,
  ): Promise<KakaoPlace[]> {
    const url =
      `${this.KAKAO_API_BASE}/search/category.json` +
      `?category_group_code=${categoryGroupCode}` +
      `&x=${x}&y=${y}&radius=${radius}&size=15`;
    const result = await this.kakaoGet(url, apiKey);
    if (!result || !result.documents) return [];
    return result.documents as KakaoPlace[];
  }

  async getInfra(address: string): Promise<NearbyInfraResult | null> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.logger.warn('KAKAO_REST_API_KEY 미설정 — 주변 인프라 조회 스킵');
      return null;
    }

    const coords = await this.addressToCoords(address, apiKey);
    if (!coords) {
      this.logger.warn(`주소 좌표 변환 실패: ${address}`);
      return null;
    }

    const [subwayRaw, schoolsRaw, hospitalsRaw, martsRaw] = await Promise.all([
      this.searchCategory('SW8', coords.x, coords.y, 1500, apiKey),
      this.searchCategory('SC4', coords.x, coords.y, 1000, apiKey),
      this.searchCategory('HP8', coords.x, coords.y, 1000, apiKey),
      this.searchCategory('MT1', coords.x, coords.y, 500, apiKey),
    ]);

    return {
      subway: subwayRaw.map((p) => ({
        name: p.place_name,
        distance: parseInt(p.distance, 10) || 0,
      })),
      schools: schoolsRaw.map((p) => ({
        name: p.place_name,
        type: p.category_name,
        distance: parseInt(p.distance, 10) || 0,
      })),
      hospitals: hospitalsRaw.map((p) => ({
        name: p.place_name,
        distance: parseInt(p.distance, 10) || 0,
      })),
      marts: martsRaw.map((p) => ({
        name: p.place_name,
        distance: parseInt(p.distance, 10) || 0,
      })),
    };
  }
}
