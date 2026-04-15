import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as https from 'https';
import * as http from 'http';

export interface RecentPricesResult {
  averagePrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  transactionCount: number;
  recentTransactions: Array<{
    aptName: string;
    price: number;
    area: number;
    floor: number;
    dealDate: string;
  }>;
}

export interface GapAnalysisResult {
  averageMarketPrice: number | null;
  gapPercent: number | null;
  gapAmount: number | null;
  verdict: '시세 대비 저렴' | '시세 수준' | '시세 대비 비쌈' | '비교 불가';
  transactionCount: number;
}

@Injectable()
export class RealEstatePriceService {
  private readonly logger = new Logger(RealEstatePriceService.name);

  private readonly API_URL =
    'http://openapi.molit.go.kr/OpenAPI_ToolInstall498/service/rest/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev';

  private readonly LAWD_CODES: Record<string, string> = {
    // 서울특별시
    '서울특별시 강남구': '11680',
    '서울특별시 강동구': '11740',
    '서울특별시 강북구': '11305',
    '서울특별시 강서구': '11500',
    '서울특별시 관악구': '11620',
    '서울특별시 광진구': '11215',
    '서울특별시 구로구': '11530',
    '서울특별시 금천구': '11545',
    '서울특별시 노원구': '11350',
    '서울특별시 도봉구': '11320',
    '서울특별시 동대문구': '11230',
    '서울특별시 동작구': '11590',
    '서울특별시 마포구': '11440',
    '서울특별시 서대문구': '11410',
    '서울특별시 서초구': '11650',
    '서울특별시 성동구': '11200',
    '서울특별시 성북구': '11290',
    '서울특별시 송파구': '11710',
    '서울특별시 양천구': '11470',
    '서울특별시 영등포구': '11560',
    '서울특별시 용산구': '11170',
    '서울특별시 은평구': '11380',
    '서울특별시 종로구': '11110',
    '서울특별시 중구': '11140',
    '서울특별시 중랑구': '11260',
    // 경기도 주요 시군구
    '경기도 성남시 분당구': '41135',
    '경기도 수원시 영통구': '41117',
    '경기도 수원시 팔달구': '41115',
    '경기도 용인시 수지구': '41465',
    '경기도 고양시 일산동구': '41285',
    '경기도 고양시 일산서구': '41287',
    '경기도 과천시': '41290',
    '경기도 안양시 동안구': '41173',
    // 인천광역시
    '인천광역시 연수구': '28185',
    '인천광역시 서구': '28260',
    '인천광역시 남동구': '28200',
  };

  constructor(private readonly config: ConfigService) {}

  /**
   * 주소에서 법정동코드(5자리) 추출
   * "서울특별시 서초구 반포동 123" → "11650"
   */
  private getLawdCode(address: string): string | null {
    if (!address) return null;

    for (const [key, code] of Object.entries(this.LAWD_CODES)) {
      if (address.includes(key.split(' ')[0]) && address.includes(key.split(' ')[1] ?? '')) {
        // 3-part key (e.g. '경기도 성남시 분당구') requires all three parts
        const parts = key.split(' ');
        if (parts.length === 3) {
          if (
            address.includes(parts[0]) &&
            address.includes(parts[1]) &&
            address.includes(parts[2])
          ) {
            return code;
          }
        } else {
          return code;
        }
      }
    }
    return null;
  }

  /**
   * 최근 6개월 거래 년월 목록 반환 (YYYYMM 형식)
   */
  private getRecentMonths(count = 6): string[] {
    const months: string[] = [];
    const now = new Date();
    for (let i = 0; i < count; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const yyyymm = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.push(yyyymm);
    }
    return months;
  }

  /**
   * XML 응답에서 단순 태그 값 추출
   */
  private extractXmlValue(xml: string, tag: string): string {
    const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
    return match ? match[1].trim() : '';
  }

  /**
   * XML 응답에서 item 블록 배열 파싱
   */
  private parseItems(xml: string): Array<Record<string, string>> {
    const items: Array<Record<string, string>> = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let match: RegExpExecArray | null;

    while ((match = itemRegex.exec(xml)) !== null) {
      const block = match[1];
      const tagRegex = /<(\w+)>([^<]*)<\/\1>/g;
      const item: Record<string, string> = {};
      let tagMatch: RegExpExecArray | null;
      while ((tagMatch = tagRegex.exec(block)) !== null) {
        item[tagMatch[1]] = tagMatch[2].trim();
      }
      items.push(item);
    }
    return items;
  }

  /**
   * 실거래가 API 단일 호출
   */
  private async fetchPrices(
    lawdCd: string,
    dealYmd: string,
    serviceKey: string,
  ): Promise<Array<Record<string, string>>> {
    const url = `${this.API_URL}?LAWD_CD=${lawdCd}&DEAL_YMD=${dealYmd}&serviceKey=${encodeURIComponent(serviceKey)}&numOfRows=100&pageNo=1`;

    return new Promise((resolve) => {
      const protocol = url.startsWith('https') ? https : http;
      const req = protocol.get(url, (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => {
          data += chunk.toString();
        });
        res.on('end', () => {
          try {
            const items = this.parseItems(data);
            resolve(items);
          } catch (e) {
            this.logger.warn(`XML 파싱 오류 (${lawdCd}/${dealYmd}): ${(e as Error).message}`);
            resolve([]);
          }
        });
      });

      req.on('error', (e) => {
        this.logger.warn(`실거래가 API 요청 오류: ${e.message}`);
        resolve([]);
      });

      req.setTimeout(10000, () => {
        req.destroy();
        this.logger.warn(`실거래가 API 타임아웃 (${lawdCd}/${dealYmd})`);
        resolve([]);
      });
    });
  }

  /**
   * 최근 6개월 실거래가 조회
   */
  async getRecentPrices(address: string, area: number): Promise<RecentPricesResult> {
    const apiKey = this.config.get<string>('REAL_ESTATE_API_KEY');
    if (!apiKey) {
      this.logger.warn('REAL_ESTATE_API_KEY 미설정 — 실거래가 조회 스킵');
      return {
        averagePrice: null,
        minPrice: null,
        maxPrice: null,
        transactionCount: 0,
        recentTransactions: [],
      };
    }

    const lawdCode = this.getLawdCode(address);
    if (!lawdCode) {
      this.logger.warn(`법정동코드 매핑 실패: ${address}`);
      return {
        averagePrice: null,
        minPrice: null,
        maxPrice: null,
        transactionCount: 0,
        recentTransactions: [],
      };
    }

    const months = this.getRecentMonths(6);
    const allItems: Array<Record<string, string>> = [];

    for (const month of months) {
      try {
        const items = await this.fetchPrices(lawdCode, month, apiKey);
        allItems.push(...items);
      } catch (e) {
        this.logger.warn(`월별 조회 오류 (${month}): ${(e as Error).message}`);
      }
    }

    if (allItems.length === 0) {
      return {
        averagePrice: null,
        minPrice: null,
        maxPrice: null,
        transactionCount: 0,
        recentTransactions: [],
      };
    }

    // 면적 ±10 m² 범위 필터링
    const areaMargin = 10;
    const filtered = allItems.filter((item) => {
      const itemArea = parseFloat(item['excluUseAr'] ?? item['전용면적'] ?? '0');
      return Math.abs(itemArea - area) <= areaMargin;
    });

    const target = filtered.length > 0 ? filtered : allItems;

    const prices = target
      .map((item) => {
        const rawPrice = (item['dealAmount'] ?? item['거래금액'] ?? '').replace(/,/g, '');
        return parseInt(rawPrice, 10) * 10000; // 만원 → 원
      })
      .filter((p) => !isNaN(p) && p > 0);

    if (prices.length === 0) {
      return {
        averagePrice: null,
        minPrice: null,
        maxPrice: null,
        transactionCount: 0,
        recentTransactions: [],
      };
    }

    const sum = prices.reduce((a, b) => a + b, 0);
    const averagePrice = Math.round(sum / prices.length);
    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);

    const recentTransactions = target.slice(0, 10).map((item) => {
      const rawPrice = (item['dealAmount'] ?? item['거래금액'] ?? '').replace(/,/g, '');
      const year = item['dealYear'] ?? item['년'] ?? '';
      const month = item['dealMonth'] ?? item['월'] ?? '';
      const day = item['dealDay'] ?? item['일'] ?? '';
      return {
        aptName: item['aptNm'] ?? item['아파트'] ?? '',
        price: parseInt(rawPrice, 10) * 10000,
        area: parseFloat(item['excluUseAr'] ?? item['전용면적'] ?? '0'),
        floor: parseInt(item['floor'] ?? item['층'] ?? '0', 10),
        dealDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    });

    return { averagePrice, minPrice, maxPrice, transactionCount: prices.length, recentTransactions };
  }

  /**
   * 분양가 vs 시세 갭 분석
   */
  async analyzeGap(
    address: string,
    priceMin: number,
    priceMax: number,
    area: number,
  ): Promise<GapAnalysisResult> {
    try {
      const result = await this.getRecentPrices(address, area);

      if (result.averagePrice === null || result.transactionCount === 0) {
        return {
          averageMarketPrice: null,
          gapPercent: null,
          gapAmount: null,
          verdict: '비교 불가',
          transactionCount: 0,
        };
      }

      const avgListingPrice = Math.round((priceMin + priceMax) / 2);
      const gapAmount = avgListingPrice - result.averagePrice;
      // Division by zero 방어: averagePrice가 0이면 비교 불가
      if (result.averagePrice === 0) {
        return {
          averageMarketPrice: 0,
          gapPercent: null,
          gapAmount: null,
          verdict: '비교 불가',
          transactionCount: result.transactionCount,
        };
      }
      const gapPercent = Math.round((gapAmount / result.averagePrice) * 1000) / 10; // 소수점 1자리

      let verdict: GapAnalysisResult['verdict'];
      if (gapPercent <= -5) {
        verdict = '시세 대비 저렴';
      } else if (gapPercent >= 5) {
        verdict = '시세 대비 비쌈';
      } else {
        verdict = '시세 수준';
      }

      return {
        averageMarketPrice: result.averagePrice,
        gapPercent,
        gapAmount,
        verdict,
        transactionCount: result.transactionCount,
      };
    } catch (e) {
      this.logger.error(`갭 분석 오류: ${(e as Error).message}`);
      return {
        averageMarketPrice: null,
        gapPercent: null,
        gapAmount: null,
        verdict: '비교 불가',
        transactionCount: 0,
      };
    }
  }
}
