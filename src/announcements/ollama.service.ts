// Design Ref: §6 — OllamaService, 정규식 기반 구조화 추출 + LLM summary
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

export interface StructuredSummary {
  keyAdvantages: string[];
  cautions: string[];
  winConditions: string;
  competitionLevel: '높음' | '보통' | '낮음';
  oneLiner: string;
}

export interface ParsedAnnouncementDto {
  name: string | null;
  developer: string | null;
  location: string | null;
  total_units: number | null;
  price_min: number | null;
  price_max: number | null;
  apply_start_date: string | null;
  apply_end_date: string | null;
  move_in_date: string | null;
  winner_announce_date: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  special_supply: Record<string, number> | null;
  transfer_restriction: string | null;
  residence_requirement: string | null;
  income_requirement: string | null;
  payment_schedule: { deposit?: string; interim?: string; balance?: string } | null;
  constructor_name: string | null;
  price_cap_applied: boolean | null;
  balcony_expansion: { available: boolean; cost?: string } | null;
  floor_prices: Array<{ floor: string; price: number }> | null;
  summary_text: string | null;
  structured_summary: StructuredSummary | null;
  unit_types: Array<{
    type_name: string | null;
    area: number | null;
    supply_count: number | null;
    price: number | null;
  }>;
}

@Injectable()
export class OllamaService {
  private readonly logger = new Logger(OllamaService.name);
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeout: number;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = config.get<string>('OLLAMA_BASE_URL', 'http://localhost:11434');
    this.model = config.get<string>('OLLAMA_MODEL', 'qwen2.5:7b');
    this.timeout = config.get<number>('OLLAMA_TIMEOUT', 120000);
  }

  async analyze(rawText: string): Promise<ParsedAnnouncementDto> {
    const lines = rawText.split('\n').map((l) => l.trim()).filter(Boolean);
    this.logger.log(`정규식 기반 분석 시작 (${lines.length}줄)`);

    // 1. 구조화 필드: 정규식 추출
    const unitTypes = this.extractUnitTypes(rawText);
    const prices = unitTypes.map((u) => u.price).filter((p): p is number => p !== null);
    const contractDates = this.extractContractDate(rawText);

    const structured: Omit<ParsedAnnouncementDto, 'summary_text' | 'structured_summary'> = {
      name: this.extractName(lines),
      developer: this.extractDeveloper(rawText),
      location: this.extractLocation(lines),
      total_units: this.extractTotalUnits(rawText),
      price_min: prices.length ? Math.min(...prices) : null,
      price_max: prices.length ? Math.max(...prices) : null,
      apply_start_date: this.extractApplyDate(rawText, 'start'),
      apply_end_date: this.extractApplyDate(rawText, 'end'),
      move_in_date: this.extractMoveInDate(rawText),
      winner_announce_date: this.extractWinnerAnnounceDate(rawText),
      contract_start_date: contractDates.start,
      contract_end_date: contractDates.end,
      special_supply: this.extractSpecialSupply(rawText),
      transfer_restriction: this.extractTransferRestriction(rawText),
      residence_requirement: this.extractResidenceRequirement(rawText),
      income_requirement: this.extractIncomeRequirement(rawText),
      payment_schedule: this.extractPaymentSchedule(rawText),
      constructor_name: this.extractConstructor(rawText),
      price_cap_applied: this.extractPriceCapApplied(rawText),
      balcony_expansion: this.extractBalconyExpansion(rawText),
      floor_prices: this.extractFloorPrices(rawText),
      unit_types: unitTypes,
    };

    // 2. LLM 검증: 파싱 결과를 rawText와 비교하여 오류 감지/교정
    const verified = await this.verifyParsedData(rawText, structured).catch((err) => {
      this.logger.warn(`LLM 검증 실패 (원본 데이터 유지): ${err.message}`);
      return structured;
    });

    // 3. summary_text: LLM 자연어 단락 생성 (실패 시 null)
    const summary_text = await this.generateSummary(rawText, verified).catch((err) => {
      this.logger.warn(`LLM summary 실패: ${err.message}`);
      return null;
    });

    this.logger.log(`분석 완료: name=${verified.name?.slice(0, 20)}, units=${verified.total_units}`);
    return { ...verified, summary_text, structured_summary: null };
  }

  // ── 공고명 클린업 ──────────────────────────────────────────────────────────
  private cleanName(raw: string): string {
    return raw
      .replace(/^[■●▶◆▪※◎•【\s]+/, '')  // 앞 불릿/공백
      .replace(/[】\s]+$/, '')              // 뒷 불릿/공백
      .replace(/\s*\(정정\)\s*$/, ' (정정)') // (정정) 정규화
      .trim();
  }

  // ── 이름 추출 ─────────────────────────────────────────────────────────────
  private extractName(lines: string[]): string | null {
    // 필터링 조건 공통: 본문/테이블 헤더/안내문 제외
    const isBodyLine = (l: string) =>
      !/^[■●▶◆▪※◎•【]/.test(l) &&
      !/^구분/.test(l) &&
      !l.includes('공고일') &&
      !l.includes('이전') &&
      !l.includes('이후') &&
      !l.includes('승인') &&
      !l.includes('공고문') &&
      !l.includes('당첨자') &&
      !l.includes('1인 1건') &&
      !l.includes('신청이 가능') &&
      !l.includes('내용') &&
      !l.includes('숙지') &&
      !l.includes('제1절') &&
      !l.includes('제2절') &&
      !l.includes('다음과 같이') &&
      !l.includes('아래와 같이') &&
      !l.includes('귀하') &&
      !/제\d+조/.test(l) &&
      !/제\d+절/.test(l) &&
      !/\d+항/.test(l) &&
      !/\d{4}\.\d{2}\.\d{2}/.test(l);

    // 패턴 1: "입주자모집공고" 키워드 포함 줄 (기존 로직)
    const raw1 = lines.find(
      (l) =>
        l.includes('입주자모집공고') &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l),
    ) ?? null;
    if (raw1) return this.cleanName(raw1);

    // 패턴 1-B: "모집공고" / "분양공고" 키워드만 포함 (입주자 없는 짧은 제목)
    const raw1b = lines.find(
      (l) =>
        /(?:모집공고|분양공고|공급공고)/.test(l) &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l) &&
        /(?:아파트|오피스텔|도시형|주택|단지|지구|블록)/.test(l),
    ) ?? null;
    if (raw1b) return this.cleanName(raw1b);

    // 패턴 2: 사전청약 공고명 — "사전청약" 포함 제목 줄
    const raw2 = lines.find(
      (l) =>
        l.includes('사전청약') &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l) &&
        /(?:아파트|오피스텔|단지|지구)/.test(l),
    ) ?? null;
    if (raw2) return this.cleanName(raw2);

    // 패턴 2-B: "사전청약" 단독 포함 줄 (단지 키워드 없어도 허용)
    const raw2b = lines.find(
      (l) =>
        l.includes('사전청약') &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l),
    ) ?? null;
    if (raw2b) return this.cleanName(raw2b);

    // 패턴 3: "(정정)" 포함 정정 공고 — 정정 공고는 앞에 단지명이 있음
    const raw3 = lines.find(
      (l) =>
        l.includes('(정정)') &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l) &&
        /(?:아파트|오피스텔|단지|공고)/.test(l),
    ) ?? null;
    if (raw3) return this.cleanName(raw3);

    // 패턴 4: 아파트/오피스텔/도시형 키워드 포함 제목 줄 탐지
    // 제목은 보통 앞쪽 30줄 안에 나타남
    const titleKeywords = /(?:아파트|오피스텔|도시형|단지)\s*(?:입주자모집공고|분양공고|모집공고)/;
    const raw4 = lines.slice(0, 30).find(
      (l) =>
        titleKeywords.test(l) &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l),
    ) ?? null;
    if (raw4) return this.cleanName(raw4);

    // 패턴 5: "N지구" + 단지명 형식의 제목 (지구명 포함 공고)
    const raw5 = lines.slice(0, 20).find(
      (l) =>
        /\d지구/.test(l) &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l),
    ) ?? null;
    if (raw5) return this.cleanName(raw5);

    // 패턴 6: 앞 20줄 중 짧고 단지명+공고 의미가 있는 줄
    // 예: "인천검단 AA14블록 공공분양주택 입주자 모집공고"
    const raw6 = lines.slice(0, 20).find(
      (l) =>
        /(?:공공분양|민간분양|공공임대|민간임대|뉴홈|행복주택)/.test(l) &&
        l.length > 5 &&
        l.length <= 50 &&
        isBodyLine(l),
    ) ?? null;
    if (raw6) return this.cleanName(raw6);

    return null;
  }

  // ── 시행사/건설사 추출 ────────────────────────────────────────────────────
  private extractDeveloper(text: string): string | null {
    // ── 공공 시행사 ──
    const publicCandidates = [
      { key: '한국토지주택공사', name: '한국토지주택공사(LH)' },
      { key: 'LH공사', name: '한국토지주택공사(LH)' },
      { key: 'LH에서', name: '한국토지주택공사(LH)' },
      { key: 'LH청약', name: '한국토지주택공사(LH)' },
      { key: '서울주택도시공사', name: '서울주택도시공사(SH)' },
      { key: 'SH공사', name: '서울주택도시공사(SH)' },
      { key: '경기주택도시공사', name: '경기주택도시공사(GH)' },
      { key: 'GH공사', name: '경기주택도시공사(GH)' },
      { key: '인천도시공사', name: '인천도시공사' },
      { key: '부산도시공사', name: '부산도시공사' },
      { key: '대구도시공사', name: '대구도시공사' },
      { key: '광주도시공사', name: '광주도시공사' },
      { key: '대전도시공사', name: '대전도시공사' },
      { key: '경남개발공사', name: '경남개발공사' },
      { key: '충남개발공사', name: '충남개발공사' },
      { key: '전남개발공사', name: '전남개발공사' },
    ];
    for (const c of publicCandidates) {
      if (text.includes(c.key)) return c.name;
    }
    // fallback: "LH" 단독 포함 시
    if (/\bLH\b/.test(text)) return '한국토지주택공사(LH)';
    if (/\bSH\b/.test(text)) return '서울주택도시공사(SH)';
    if (/\bGH\b/.test(text)) return '경기주택도시공사(GH)';

    // ── "사업주체", "시행사", "건설사" 패턴 우선 탐색 ──
    const bizPatterns = [
      /사업주체\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /시\s*행\s*사\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /건\s*설\s*사\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /분양\s*대리인\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /시행\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
    ];
    for (const pat of bizPatterns) {
      const m = text.match(pat);
      if (m) {
        const candidate = m[1].trim();
        if (candidate.length >= 2) return candidate;
      }
    }

    // ── 민간 건설사/시행사: 회사명 직접 탐색 ──
    const privateCandidates = [
      'HDC현대산업개발', '현대건설', '현대엔지니어링', '현대ENG',
      '대우건설', '두산건설', '두산중공업',
      'DL이앤씨', 'DL건설', 'GS건설', 'GS이니마',
      '롯데건설', '롯데캐슬',
      '포스코이앤씨', '포스코건설',
      '호반건설', '호반산업',
      '제일건설', '태영건설', '한화건설', '한화포레나',
      '대림산업', '대림건설',
      'SK에코플랜트', 'SK건설',
      '삼성물산', '삼성래미안',
      '한국토지신탁', '한국자산신탁',
      '코오롱글로벌', '코오롱건설',
      '효성중공업', '효성건설',
      '중흥건설', '중흥토건',
      'KCC건설', 'KCC',
      '금호건설', '아이에스동서',
      '반도건설', '서희건설', '한신공영',
      '우미건설', '동원개발', '제이에스글로벌',
      '한라건설', '한라', '계룡건설',
      '신동아건설', '동부건설', '쌍용건설',
      '남광토건', '한양', '금강주택',
      // 추가 민간 건설사
      '이지건설', '이지더원', '아이파크', 'HDC',
      '힐스테이트', '제이디', 'JD건설',
      '대방건설', '대방디엔씨',
      '에스케이뷰', '자이', 'e편한세상',
      '더샵', '래미안', '푸르지오', '아이파크', '힐스테이트',
      '브레인시티', '제일풍경채', '엘크루', '에일린의뜰',
      '우남건설', '신영', '신영건설', '동양건설산업',
      '보성건설', '영무건설', '아이에스', '제이에스',
      '엠디엠', 'MDM', '대성건설', '일성건설',
      '극동건설', '동신건설', '삼부토건', '진흥기업',
      '원건설', '원흥건설', '청구건설', '청구',
      '무학건설', '경동건설', '한일건설', '한일시멘트',
      '경남기업', '라온건설', '라온', '모아주택산업',
      '삼익THK', '삼호건설', '에이치디씨', '에코시티',
    ];
    for (const name of privateCandidates) {
      if (text.includes(name)) return name;
    }

    return null;
  }

  // ── 공급위치 추출 ─────────────────────────────────────────────────────────
  private extractLocation(lines: string[]): string | null {
    // 위치 관련 키워드 모두 탐색 (우선순위순)
    const locationKeywords = [
      '공급위치', '공급 위치',
      '사업지 위치', '건설지 위치', '사업지위치', '건설지위치',
      '사업장 위치', '건설장소', '사업 위치',
      '위치',
    ];
    let idx = -1;
    for (const kw of locationKeywords) {
      const found = lines.findIndex((l) => l.includes(kw));
      if (found >= 0) { idx = found; break; }
    }

    if (idx < 0) {
      // 대안 1: "경기도/서울/인천/..." 시도명 포함 불릿 줄
      const addrLine = lines.find(
        (l) => /^[-•■▪◆]\s*\S+\s*[:：]\s*(경기도|서울특별시|인천광역시|부산광역시|대구광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|강원도|충청북도|충청남도|전라북도|전라남도|경상북도|경상남도|제주도)/.test(l),
      );
      if (addrLine) {
        return addrLine.replace(/^[-•■▪◆]\s*\S+\s*[:：]\s*/, '').split(/[,·]|\s+총\s/)[0].trim();
      }
      // 대안 2: 도로명 주소 패턴 (시/도 + 시/구 + 도로명/동) — 강화판
      const roadAddrPattern = /(?:서울특별시|경기도|인천광역시|부산광역시|대구광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|강원(?:특별자치도|도)|충청북도|충청남도|전라북도|전(?:북|라북)특별자치도|전라남도|경상북도|경상남도|제주(?:특별자치도|도)).{1,40}(?:로|길)\s*\d+/;
      const roadAddr = lines.find((l) => roadAddrPattern.test(l));
      if (roadAddr) {
        // 도로명 주소만 추출 (앞쪽 불릿 등 제거)
        const m = roadAddr.match(roadAddrPattern);
        return m ? m[0].trim() : roadAddr.trim();
      }
      // 대안 3: 지번 주소 패턴 (시도 + 시군구 + 동/읍/면 + 번지)
      const lotAddrPattern = /(?:서울|경기|인천|부산|대구|광주|대전|울산|세종|강원|충북|충남|전북|전남|경북|경남|제주).{1,10}(?:시|군|구).{1,30}(?:동|읍|면)\s*\d+(?:-\d+)?(?:\s*번지|\s*일원)?/;
      const lotAddr = lines.find((l) => lotAddrPattern.test(l));
      if (lotAddr) {
        const m = lotAddr.match(lotAddrPattern);
        return m ? m[0].trim() : lotAddr.trim();
      }
      return null;
    }

    // 방법 1: 같은 줄에 "공급위치 : 주소" 형태로 인라인 기재 (가장 일반적)
    // 예: "■ 공급위치 : 서울특별시 서초구 서초동 1333번지 일원"
    const inlineMatch = lines[idx].match(/(?:공급\s*위치|사업지\s*위치|건설지\s*위치|사업장\s*위치|건설장소|사업\s*위치|위치)\s*[:：]\s*(.+)/);
    if (inlineMatch) {
      const addr = inlineMatch[1]
        .replace(/^[■●▶◆▪※◎•\s]+/, '')  // 앞쪽 불릿 제거
        .trim();
      if (addr.length >= 3) return addr;
    }

    // 방법 2: "공급위치" 이후 여러 줄에 주소 나열 (다단지 공고)
    const locations: string[] = [];
    for (let i = idx; i < Math.min(idx + 15, lines.length); i++) {
      const m = lines[i].match(/[-•■▪◆]\s*\S+?\s*[:：]\s*(.+?(?:일원|동\s*일원|번지))/);
      if (m) locations.push(m[1].trim());
    }
    if (locations.length) {
      return locations.slice(0, 3).join(' / ');
    }

    // 방법 3: 다음 줄이 주소인 경우 (공급위치 헤더만 단독 줄)
    for (let offset = 1; offset <= 3; offset++) {
      if (idx + offset >= lines.length) break;
      const nextLine = lines[idx + offset];
      // 다음 줄이 주소가 아닌 "공급규모" 등이면 스킵
      if (/공급규모|공급대상|공급호수|공급금액/.test(nextLine)) continue;
      // 주소처럼 보이는지 확인 (도로명 또는 지번 주소)
      if (/(?:특별시|광역시|특별자치시|특별자치도|도)\s/.test(nextLine) ||
          /(?:시|군|구).{0,20}(?:로|길)\s*\d+/.test(nextLine) ||
          /(?:시|군|구).{0,20}(?:동|읍|면)\s*\d+/.test(nextLine)) {
        return nextLine.trim();
      }
    }
    return null;
  }

  // ── 총 세대수 추출 ────────────────────────────────────────────────────────
  private readonly MAX_UNITS = 99999; // 파싱 오류 방지: 이 값 초과 시 무효 처리

  private extractTotalUnits(text: string): number | null {
    const parse = (s: string): number | null => {
      const v = parseInt(s.replace(/,/g, ''), 10);
      return v > 0 && v <= this.MAX_UNITS ? v : null;
    };

    // 패턴 0 (최우선): "일반분양 N세대" / "일반분양 총 N세대"
    // (\d{1,6}(?:,\d{3})*) — 최대 6자리 숫자(콤마 포함)로 제한
    const generalMatch = text.match(/일반분양\s*(?:총\s*)?(\d{1,6}(?:,\d{3})*)\s*세대/);
    if (generalMatch) {
      const v = parse(generalMatch[1]);
      if (v !== null) return v;
    }

    // 패턴 0-B: "공급세대수 N세대" / "공급 세대수 : N세대"
    const supplyCountMatch = text.match(/공급\s*세대수\s*[:：]?\s*(\d{1,6}(?:,\d{3})*)\s*세대/);
    if (supplyCountMatch) {
      const v = parse(supplyCountMatch[1]);
      if (v !== null) return v;
    }

    // 패턴 0-C: "총 공급세대 N세대"
    const totalSupplyMatch = text.match(/총\s*공급\s*세대\s*[:：]?\s*(\d{1,6}(?:,\d{3})*)\s*세대/);
    if (totalSupplyMatch) {
      const v = parse(totalSupplyMatch[1]);
      if (v !== null) return v;
    }

    // 패턴 1: "공급호수 N호" (호 단위: 사전청약 공급 사이트별 대표 수치)
    const hoMatches = [...text.matchAll(/공급호수\s*(\d{1,6}(?:,\d{3})*)호/g)];
    if (hoMatches.length) {
      const total = hoMatches.reduce((acc, m) => acc + (parse(m[1]) ?? 0), 0);
      if (total > 0 && total <= this.MAX_UNITS) return total;
    }

    // 패턴 2: 세대 단위 (ho 없을 때 fallback, 중복 방지를 위해 Set 사용)
    const unitLines = new Set<string>();
    for (const m of text.matchAll(/공급호수\s*(\d{1,6}(?:,\d{3})*)세대/g)) {
      unitLines.add(m[0]);
    }
    if (unitLines.size) {
      const total = [...unitLines].reduce((acc, line) => {
        const n = line.match(/(\d{1,6}(?:,\d{3})*)세대/);
        return acc + (n ? (parse(n[1]) ?? 0) : 0);
      }, 0);
      if (total > 0 && total <= this.MAX_UNITS) return total;
    }

    // 패턴 2-B: "공급규모 N세대" / "규모 N세대"
    const scaleMatch = text.match(/공급\s*규모\s*[:：]?\s*(?:[^\n]{0,30}?)(\d{1,6}(?:,\d{3})*)\s*세대/);
    if (scaleMatch) {
      const v = parse(scaleMatch[1]);
      if (v !== null) return v;
    }

    // 패턴 3: "총 N,NNN세대" (조합원 포함 전체 — 최후 fallback)
    const totalMatch = text.match(/총\s*(\d{1,6}(?:,\d{3})*)\s*세대/);
    if (totalMatch) return parse(totalMatch[1]);

    return null;
  }

  // ── 청약 신청일 추출 ──────────────────────────────────────────────────────
  // PDF의 날짜 따옴표는 U+2019 RIGHT SINGLE QUOTATION MARK (') 사용
  private readonly QUOTE = `[\u2018\u2019\u0027]`; // 유니코드 좌/우 작은따옴표 + ASCII 아포스트로피

  private extractApplyDate(text: string, type: 'start' | 'end'): string | null {
    // ── Step 1: 일정 테이블 구조 기반 파싱 (가장 정확) ──
    // 헤더: "구분 입주자모집공고일 특별공급접수일 1순위접수일 2순위접수일 당첨자발표일 서류접수 계약체결"
    // 데이터: "일정 2026.03.20.(금) 2026.03.31.(화) ..."
    const tableResult = this.extractApplyDateFromTable(text);
    if (tableResult) {
      return type === 'start' ? tableResult.start : tableResult.end;
    }

    // ── Step 1-B: "1순위 청약" 직후 날짜 패턴 ──
    // 예: "1순위 청약 접수일 : 2026.04.10.(목) ~ 2026.04.11.(금)"
    const rank1Patterns = [
      /1순위\s*(?:청약\s*)?접수[^\n]{0,50}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,50}?(?:~|∼|~)[\s\S]{0,50}?(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      /1순위[^\n]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/,
    ];
    for (const pat of rank1Patterns) {
      const m = text.match(pat);
      if (m) {
        const startDate = `${m[1]}-${m[2]}-${m[3]}`;
        const endDate = `${m[4]}-${m[5]}-${m[6]}`;
        return type === 'start' ? startDate : endDate;
      }
    }

    // ── Step 1-C: "접수기간" 키워드 근처 날짜 범위 추출 ──
    // 예: "청약 접수기간 : 2026.04.07. ~ 2026.04.08."
    const rangePattern = /(?:접수기간|청약기간|신청기간)[^\n]{0,50}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,50}?(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/;
    const rangeMatch = text.match(rangePattern);
    if (rangeMatch) {
      const startDate = `${rangeMatch[1]}-${rangeMatch[2]}-${rangeMatch[3]}`;
      const endDate = `${rangeMatch[4]}-${rangeMatch[5]}-${rangeMatch[6]}`;
      return type === 'start' ? startDate : endDate;
    }

    // ── Step 1-D: 단일 날짜 "YYYY.MM.DD ~ YYYY.MM.DD" 범위 패턴 (일정 블록 전체) ──
    const dateRangePattern = /(\d{4})[.\-](\d{2})[.\-](\d{2})\s*(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/g;
    const rangeResults: Array<{ start: string; end: string }> = [];
    // 청약 일정 관련 키워드 앞뒤 300자 내에서 탐색
    const schedKeywords = ['청약', '접수', '특별공급', '1순위', '2순위'];
    for (const kw of schedKeywords) {
      const kwIdx = text.indexOf(kw);
      if (kwIdx < 0) continue;
      const zone = text.slice(Math.max(0, kwIdx - 50), kwIdx + 500);
      for (const m of zone.matchAll(dateRangePattern)) {
        rangeResults.push({ start: `${m[1]}-${m[2]}-${m[3]}`, end: `${m[4]}-${m[5]}-${m[6]}` });
      }
      if (rangeResults.length) break;
    }
    if (rangeResults.length) {
      // 가장 이른 시작일과 가장 늦은 종료일
      const starts = rangeResults.map((r) => r.start).sort();
      const ends = rangeResults.map((r) => r.end).sort();
      return type === 'start' ? starts[0] : ends[ends.length - 1];
    }

    // ── Step 2: fallback — 청약 일정 블록에서 날짜 수집 ──
    const schedAnchors = [
      /접수일/g, /청약\s*일정/g, /일정\s*구분/g, /신청\s*일정/g,
    ];
    let schedZone = '';
    for (const pat of schedAnchors) {
      const m = pat.exec(text);
      if (m) {
        schedZone = text.slice(Math.max(0, m.index - 200), m.index + 800);
        break;
      }
    }

    const datePattern = /(\d{4})[.\-](\d{2})[.\-](\d{2})/g;
    const shortDatePattern = new RegExp(`${this.QUOTE}(\\d{2})\\.(\\d{2})\\.(\\d{2})`, 'g');
    const source = schedZone || text;

    const allDates: string[] = [];
    for (const m of source.matchAll(datePattern)) {
      allDates.push(`${m[1]}-${m[2]}-${m[3]}`);
    }
    for (const m of source.matchAll(shortDatePattern)) {
      allDates.push(`20${m[1]}-${m[2]}-${m[3]}`);
    }

    // ── Step 3: 제외할 날짜 (당첨자발표, 서류접수, 계약, 공고일) ──
    const excludedDates = new Set<string>();
    const excludePatterns = [
      /당첨자\s*발표[\s\S]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/g,
      /서류\s*접수[\s\S]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/g,
      /계약\s*체결[\s\S]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/g,
      /공\s*고\s*일[\s\S]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/g,
      /입주자모집공고일[\s\S]{0,30}?(\d{4})[.\-](\d{2})[.\-](\d{2})/g,
    ];
    for (const pat of excludePatterns) {
      for (const m of text.matchAll(pat)) {
        excludedDates.add(`${m[1]}-${m[2]}-${m[3]}`);
      }
    }
    // 유니코드 따옴표 당첨자발표/서류접수/계약
    for (const kw of ['당첨자\\s*발표', '서류\\s*접수', '계약\\s*체결', '입주자모집공고일']) {
      const shortPat = new RegExp(`${kw}[\\s\\S]{0,30}?${this.QUOTE}(\\d{2})\\.(\\d{2})\\.(\\d{2})`);
      const sm = text.match(shortPat);
      if (sm) excludedDates.add(`20${sm[1]}-${sm[2]}-${sm[3]}`);
    }

    // ── Step 4: 필터링 및 결과 ──
    const now = new Date();
    const validDates = [...new Set(allDates)]
      .filter((d) => !excludedDates.has(d))
      .filter((d) => /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d))
      .filter((d) => {
        const year = parseInt(d.slice(0, 4));
        return year >= now.getFullYear() - 2 && year <= now.getFullYear() + 2;
      })
      .sort();

    if (!validDates.length) return null;
    return type === 'start' ? validDates[0] : validDates[validDates.length - 1];
  }

  /**
   * 일정 테이블에서 컬럼 순서 기반으로 청약 접수일 추출
   * 헤더 컬럼 순서: 공고일 → 특별공급 → 1순위 → 2순위 → 당첨자발표 → (서류접수) → (계약체결)
   * 핵심: "일정" 행의 **첫 줄**에만 단일값 컬럼들(공고일~당첨발표)이 나열됨.
   * 서류접수/계약체결은 범위("~")로 다음 줄에 기재되므로 첫 줄에 포함되지 않음.
   * 따라서 첫 줄 날짜에서 dates[0]=공고일, dates[마지막]=당첨발표, 나머지=접수일.
   */
  private extractApplyDateFromTable(text: string): { start: string; end: string } | null {
    // "일정" 데이터 행의 첫 줄만 추출
    const shortQuote = this.QUOTE;
    // "일정" 또는 날짜가 밀집된 행 탐색 (일정 키워드가 없는 공고 대응)
    const longFirstLine =
      text.match(/일정\s*(\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*)/) ??
      text.match(/공고일\s*(\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*)/);
    const shortFirstLine = text.match(new RegExp(`일정\\s*(${shortQuote}\\d{2}\\.\\d{2}\\.\\d{2}[^\\n]*)`));

    const firstLine = longFirstLine?.[1] || shortFirstLine?.[1];
    if (!firstLine) return null;

    // 일정 행 앞의 헤더에서 "당첨자발표" 존재 확인
    const dataIdx = text.indexOf(firstLine);
    const before = text.slice(Math.max(0, dataIdx - 600), dataIdx);
    if (!/당첨자\s*발표/.test(before)) return null;

    // 첫 줄에서 날짜 추출
    const dates: string[] = [];
    for (const m of firstLine.matchAll(/(\d{4})[.\-](\d{2})[.\-](\d{2})/g)) {
      dates.push(`${m[1]}-${m[2]}-${m[3]}`);
    }
    const shortPat = new RegExp(`${shortQuote}(\\d{2})\\.(\\d{2})\\.(\\d{2})`, 'g');
    for (const m of firstLine.matchAll(shortPat)) {
      dates.push(`20${m[1]}-${m[2]}-${m[3]}`);
    }

    // 최소 3개 필요: 공고일 + 접수일(1+) + 당첨발표일
    if (dates.length < 3) return null;

    // dates[0] = 공고일, dates[last] = 당첨발표일, dates[1..last-1] = 접수일들
    const applyDates = dates.slice(1, dates.length - 1);
    if (!applyDates.length) return null;

    const valid = applyDates
      .filter((d) => /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d))
      .sort();

    if (!valid.length) return null;
    return { start: valid[0], end: valid[valid.length - 1] };
  }

  // ── 입주예정일 추출 ───────────────────────────────────────────────────────
  // 주의: 'XX.XX.XX일경 패턴은 "본청약 예정 시기"이므로 사용하지 않는다.
  // 입주 예정 시기는 "YYYY년도" 또는 "YYYY년 M월" 형태로 기재된다.
  private extractMoveInDate(text: string): string | null {
    // 패턴 1: "본청약 및 입주 예정시기" 테이블에서 YYYY년도 추출 (사전청약)
    const schedSection = text.match(/본청약\s*(?:및\s*)?입주\s*예정시기[\s\S]{0,1500}/);
    if (schedSection) {
      const years = [...schedSection[0].matchAll(/(20\d{2})년도/g)]
        .map((m) => parseInt(m[1]))
        .filter((y) => y >= 2025);
      if (years.length) {
        const earliest = Math.min(...years);
        return `${earliest}-01-01`;
      }
    }

    // 패턴 2: "입주시기 : YYYY년 MM월" (민간분양 공고 — ■ 입주시기 : 2029년 02월 예정)
    const moveInTime = text.match(/입주\s*시기[^\n]*?(\d{4})년\s*(\d{1,2})월/);
    if (moveInTime) return `${moveInTime[1]}-${moveInTime[2].padStart(2, '0')}-01`;

    // 패턴 3: "입주예정 YYYY년 M월" (인라인 언급)
    const yearMonth = text.match(/입주\s*예정[^\n]*?(\d{4})년\s*(\d{1,2})월/);
    if (yearMonth) return `${yearMonth[1]}-${yearMonth[2].padStart(2, '0')}-01`;

    // 패턴 4: "YYYY년 상반기 입주" → YYYY-06-01 / "YYYY년 하반기 입주" → YYYY-12-01
    const halfYearMatch = text.match(/(\d{4})년\s*(상반기|하반기)\s*(?:입주|예정)/);
    if (halfYearMatch && parseInt(halfYearMatch[1]) >= 2025) {
      const month = halfYearMatch[2] === '상반기' ? '06' : '12';
      return `${halfYearMatch[1]}-${month}-01`;
    }
    // 반대 순서: "입주 예정 YYYY년 상/하반기"
    const halfYearMatch2 = text.match(/입주\s*예정[^\n]{0,30}?(\d{4})년\s*(상반기|하반기)/);
    if (halfYearMatch2 && parseInt(halfYearMatch2[1]) >= 2025) {
      const month = halfYearMatch2[2] === '상반기' ? '06' : '12';
      return `${halfYearMatch2[1]}-${month}-01`;
    }

    // 패턴 5: "입주시기 YYYY년" 또는 "입주예정시기 YYYY년"
    const yearOnly = text.match(/입주\s*(?:시기|예정)[^\n]*?(\d{4})년/);
    if (yearOnly && parseInt(yearOnly[1]) >= 2025) return `${yearOnly[1]}-01-01`;

    // 패턴 6: "준공예정" 또는 "사용승인 예정" 날짜 (입주예정일 없을 때 fallback)
    const completionMatch = text.match(/(?:준공\s*예정|사용승인\s*예정)[^\n]*?(\d{4})년\s*(\d{1,2})월/);
    if (completionMatch && parseInt(completionMatch[1]) >= 2025) {
      return `${completionMatch[1]}-${completionMatch[2].padStart(2, '0')}-01`;
    }
    const completionYearOnly = text.match(/(?:준공\s*예정|사용승인\s*예정)[^\n]*?(\d{4})년/);
    if (completionYearOnly && parseInt(completionYearOnly[1]) >= 2025) {
      return `${completionYearOnly[1]}-01-01`;
    }

    return null;
  }

  // ── 당첨자 발표일 추출 ────────────────────────────────────────────────────
  private extractWinnerAnnounceDate(text: string): string | null {
    // ── Step 1: 일정 테이블에서 컬럼 기반 추출 (가장 정확) ──
    // 헤더에 "당첨자발표" 컬럼이 있고, 데이터 행 날짜들 중 마지막 값
    const shortQuote = this.QUOTE;
    const longFirstLine =
      text.match(/일정\s*(\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*)/) ??
      text.match(/공고일\s*(\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*\d{4}[.\-]\d{2}[.\-]\d{2}[^\n]*)/);
    const shortFirstLine = text.match(new RegExp(`일정\\s*(${shortQuote}\\d{2}\\.\\d{2}\\.\\d{2}[^\\n]*)`));
    const firstLine = longFirstLine?.[1] || shortFirstLine?.[1];

    if (firstLine) {
      const dataIdx = text.indexOf(firstLine);
      const before = text.slice(Math.max(0, dataIdx - 600), dataIdx);
      if (/당첨자\s*발표/.test(before)) {
        // dates[last] = 당첨발표일 (extractApplyDateFromTable 로직과 동일)
        const dates: string[] = [];
        for (const m of firstLine.matchAll(/(\d{4})[.\-](\d{2})[.\-](\d{2})/g)) {
          dates.push(`${m[1]}-${m[2]}-${m[3]}`);
        }
        const shortPat = new RegExp(`${shortQuote}(\\d{2})\\.(\\d{2})\\.(\\d{2})`, 'g');
        for (const m of firstLine.matchAll(shortPat)) {
          dates.push(`20${m[1]}-${m[2]}-${m[3]}`);
        }
        if (dates.length >= 3) {
          const last = dates[dates.length - 1];
          if (/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(last)) return last;
        }
      }
    }

    // ── Step 2: 인라인 패턴 직접 탐색 ──
    const inlinePatterns: RegExp[] = [
      // "당첨자 발표일 YYYY.MM.DD" / "당첨자발표일 YYYY.MM.DD"
      /당첨자\s*발표\s*일\s*[:：]?\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      // "당첨자 발표 YYYY.MM.DD" / "당첨자발표 YYYY.MM.DD"
      /당첨자\s*발표\s*[:：]?\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      // "당첨자 발표 : YYYY년 MM월 DD일"
      /당첨자\s*발표\s*[:：][^\n]{0,20}?(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/,
      // "당첨자발표" 이후 50자 이내 날짜
      /당첨자\s*발표[^\n]{0,50}?(\d{4})[.\-](\d{2})[.\-](\d{2})/,
    ];
    for (const pat of inlinePatterns) {
      const m = text.match(pat);
      if (m) {
        const y = m[1], mo = m[2].padStart(2, '0'), d = m[3].padStart(2, '0');
        const date = `${y}-${mo}-${d}`;
        if (/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) return date;
      }
    }

    // ── Step 3: 유니코드 따옴표 형식 ('YY.MM.DD) ──
    const shortPat2 = new RegExp(`당첨자\\s*발표[^\\n]{0,50}?${shortQuote}(\\d{2})\\.(\\d{2})\\.(\\d{2})`);
    const sm = text.match(shortPat2);
    if (sm) {
      const date = `20${sm[1]}-${sm[2]}-${sm[3]}`;
      if (/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) return date;
    }

    return null;
  }

  // ── 계약 일정 추출 ────────────────────────────────────────────────────────
  private extractContractDate(text: string): { start: string | null; end: string | null } {
    const toDate = (y: string, mo: string, d: string): string =>
      `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const isValidDate = (s: string): boolean =>
      /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);

    // ── Step 1: 일정 테이블의 "계약체결" 컬럼 날짜 범위 ──
    // "계약체결" 헤더가 있고 데이터 행에 범위 "YYYY.MM.DD ~ YYYY.MM.DD" 형태
    const contractTablePatterns: RegExp[] = [
      /계약\s*체결[^\n]{0,100}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,30}?(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      /계약\s*기간[^\n]{0,100}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,30}?(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      /계약\s*일정[^\n]{0,100}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,30}?(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
    ];
    for (const pat of contractTablePatterns) {
      const m = text.match(pat);
      if (m) {
        const start = toDate(m[1], m[2], m[3]);
        const end = toDate(m[4], m[5], m[6]);
        if (isValidDate(start) && isValidDate(end)) return { start, end };
      }
    }

    // ── Step 2: 단일 계약일 패턴 ──
    const singleDatePatterns: RegExp[] = [
      /계약\s*일\s*[:：]?\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
      /계약\s*체결\s*[:：]?\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/,
    ];
    for (const pat of singleDatePatterns) {
      const m = text.match(pat);
      if (m) {
        const date = toDate(m[1], m[2], m[3]);
        if (isValidDate(date)) return { start: date, end: date };
      }
    }

    // ── Step 3: 유니코드 따옴표 형식 ('YY.MM.DD ~ 'YY.MM.DD) ──
    const shortQuote = this.QUOTE;
    const shortRangePattern = new RegExp(
      `계약[^\\n]{0,80}?${shortQuote}(\\d{2})\\.(\\d{2})\\.(\\d{2})[^\\n]{0,30}?(?:~|∼|~)[^\\n]{0,30}?${shortQuote}(\\d{2})\\.(\\d{2})\\.(\\d{2})`,
    );
    const srm = text.match(shortRangePattern);
    if (srm) {
      const start = `20${srm[1]}-${srm[2]}-${srm[3]}`;
      const end = `20${srm[4]}-${srm[5]}-${srm[6]}`;
      if (isValidDate(start) && isValidDate(end)) return { start, end };
    }

    // ── Step 4: 일정 테이블의 계약체결 줄 (테이블 2번째 행) ──
    // 일정 행 이후에 "계약" 키워드와 날짜 범위가 있는 경우
    const schedIdx = text.search(/일정\s*\d{4}[.\-]\d{2}[.\-]\d{2}/);
    if (schedIdx >= 0) {
      const zone = text.slice(schedIdx, schedIdx + 800);
      const zoneRangePat = /계약[^\n]{0,80}?(\d{4})[.\-](\d{2})[.\-](\d{2})[^\n]{0,30}?(?:~|∼|~)\s*(\d{4})[.\-](\d{2})[.\-](\d{2})/;
      const zm = zone.match(zoneRangePat);
      if (zm) {
        const start = toDate(zm[1], zm[2], zm[3]);
        const end = toDate(zm[4], zm[5], zm[6]);
        if (isValidDate(start) && isValidDate(end)) return { start, end };
      }
    }

    return { start: null, end: null };
  }

  // ── 특별공급 세대수 배분 추출 ─────────────────────────────────────────────
  private extractSpecialSupply(text: string): Record<string, number> | null {
    const result: Record<string, number> = {};

    // ── Step 1: "특별공급" 섹션 근처 찾기 ──
    const specialIdx = text.indexOf('특별공급');
    if (specialIdx < 0) return null;
    // 섹션은 특별공급 키워드 기준 앞 200자 + 뒤 3000자
    const section = text.slice(Math.max(0, specialIdx - 200), specialIdx + 3000);

    // ── Step 2: 컴팩트 테이블 패턴 ──
    // "신혼부부N다자녀N생애최초N노부모N기관추천N" 등 키워드+숫자 연속 형식
    const compactPatterns: Array<[string, keyof typeof result]> = [
      ['신혼부부', 'newlywed'],
      ['다자녀', 'multiChild'],
      ['생애최초', 'firstTime'],
      ['노부모\\s*부양', 'elderlyParent'],
      ['기관\\s*추천', 'institutional'],
      ['기타', 'etc'],
    ];
    for (const [keyword, key] of compactPatterns) {
      // "신혼부부 N세대" / "신혼부부N세대" / "신혼부부 : N"
      const pat = new RegExp(`${keyword}\\s*[:：]?\\s*(\\d{1,5})(?:\\s*세대)?`, 'i');
      const m = section.match(pat);
      if (m) {
        const count = parseInt(m[1], 10);
        if (count > 0 && count <= this.MAX_UNITS) {
          result[key] = count;
        }
      }
    }

    // ── Step 3: 합계 행 — 특별공급 총계 ──
    // "특별공급 합계 N" / "특별공급 N세대" (가장 먼저 나오는 큰 숫자)
    const totalPatterns: RegExp[] = [
      /특별\s*공급\s*합\s*계\s*[:：]?\s*(\d{1,5})/,
      /특별\s*공급\s*(?:총\s*)?[:：]?\s*(\d{1,5})\s*세대/,
      /특별공급\s*소\s*계\s*[:：]?\s*(\d{1,5})/,
    ];
    for (const pat of totalPatterns) {
      const m = section.match(pat);
      if (m) {
        const total = parseInt(m[1], 10);
        if (total > 0 && total <= this.MAX_UNITS) {
          result['total'] = total;
          break;
        }
      }
    }

    // ── Step 4: 테이블 행 형식 ──
    // "신혼부부가구 | 다자녀가구 | 생애최초 | ..." 헤더 이후 숫자 행
    const headerMatch = section.match(/(신혼부부|다자녀|생애최초)[^\n]*\n([^\n]+)/);
    if (headerMatch) {
      const headerLine = headerMatch[0].split('\n')[0];
      const dataLine = headerMatch[0].split('\n')[1] ?? '';
      const headers: Array<keyof typeof result> = [];
      if (/신혼부부/.test(headerLine)) headers.push('newlywed');
      if (/다자녀/.test(headerLine)) headers.push('multiChild');
      if (/생애최초/.test(headerLine)) headers.push('firstTime');
      if (/노부모/.test(headerLine)) headers.push('elderlyParent');
      if (/기관/.test(headerLine)) headers.push('institutional');
      if (/기타/.test(headerLine)) headers.push('etc');

      const nums = [...dataLine.matchAll(/(\d{1,5})/g)].map((m) => parseInt(m[1], 10));
      for (let i = 0; i < Math.min(headers.length, nums.length); i++) {
        const count = nums[i];
        if (count > 0 && count <= this.MAX_UNITS && !result[headers[i]]) {
          result[headers[i]] = count;
        }
      }
    }

    // ── Step 5: 결과가 없으면 null 반환 ──
    return Object.keys(result).length > 0 ? result : null;
  }

  // ── 평형/타입 추출 (분양가격 테이블) ────────────────────────────────────
  private extractUnitTypes(text: string): ParsedAnnouncementDto['unit_types'] {
    type UnitEntry = { typeName: string; area: number; supply_count: number | null; price: number | null };
    const areaMap = new Map<string, UnitEntry>();

    // ── Phase 1: 공급대상 테이블에서 타입/면적/세대수 추출 ──
    // PDF compact 형식: "059.9371A59A59.937121.034180.971248.6643...202202046618..."
    // 패턴: 0DD.DDDD + 타입명(59A) + 면적(59.9371) + ... + 세대수들
    this.extractFromSupplyTable(text, areaMap);

    // ── Phase 1.5: 일반 표 형식 파서 (Phase 1 실패 시) ──
    // "주택형 | 전용면적 | 공급세대수 | 분양가격" 헤더 기반 파싱
    if (!areaMap.size) {
      this.extractFromGeneralTable(text, areaMap);
    }

    // ── Phase 2: 가격 테이블에서 가격 추출하여 Phase 1 결과에 병합 ──
    this.extractPricesFromPaymentTable(text, areaMap);

    // ── Phase 3: 가격 전용 섹션에서 독립 파싱 (Phase 1 실패 시) ──
    if (!areaMap.size) {
      this.extractFromPriceSection(text, areaMap);
    }

    // ── Phase 3-B: 자연어 패턴 — "59A형 202세대" / "전용59㎡ 100세대" ──
    if (!areaMap.size) {
      this.extractFromNaturalLanguage(text, areaMap);
    }

    // ── Phase 4: Fallback — 전체 텍스트에서 타입명+면적 패턴 직접 탐색 ──
    if (!areaMap.size) {
      const fallbackPattern = /(\d{2,3}[A-Za-z가-힣]?\d?)(\d{2,3}\.\d{2,4})/g;
      for (const m of text.matchAll(fallbackPattern)) {
        const rawType = m[1];
        const area = parseFloat(m[2]);
        const areaPrefix = parseInt(rawType);
        if (Math.floor(area) !== areaPrefix) continue;
        if (area < 10 || area > 300) continue;
        const typeName = `전용 ${area}㎡ (${rawType}타입)`;
        if (!areaMap.has(rawType)) {
          areaMap.set(rawType, { typeName, area, supply_count: null, price: null });
        }
      }
      if (areaMap.size) {
        this.logger.log(`extractUnitTypes: fallback 패턴으로 ${areaMap.size}개 타입 추출 (가격 없음)`);
      }
    }

    if (!areaMap.size) {
      this.logger.warn('extractUnitTypes: 파싱 실패');
      return [];
    }

    return [...areaMap.values()]
      .sort((a, b) => a.area - b.area || a.typeName.localeCompare(b.typeName))
      .map(({ typeName, area, supply_count, price }) => ({
        type_name: typeName,
        area,
        // 비정상적으로 큰 값(파싱 오류)은 null 처리
        supply_count: (supply_count !== null && supply_count > 0 && supply_count <= this.MAX_UNITS)
          ? supply_count : null,
        price,
      }));
  }

  /**
   * 공급대상 테이블에서 타입/면적/세대수 추출
   * compact PDF 형식: "0DD.DDDD[A-Z]타입명 면적 ... 세대수들"
   * 예: "01059.37005959.370017.200076.570062.2500138.820026.44002------2-"
   *     "02059.3700A59A59.370017.240076.610062.8400139.450026.4400474571421267"
   */
  private extractFromSupplyTable(text: string, areaMap: Map<string, { typeName: string; area: number; supply_count: number | null; price: number | null }>): void {
    // 공급대상 섹션 찾기 — 키워드 배열로 확장 (가장 먼저 발견된 위치 사용)
    const supplyKeywords = ['공급대상', '공급내역', '공급 대상', '공급 내역', '주택형', '공급세대'];
    let supplyIdx = -1;
    for (const kw of supplyKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) { supplyIdx = idx; break; }
    }
    if (supplyIdx < 0) return;
    const supplySection = text.slice(supplyIdx, supplyIdx + 5000);

    // 패턴 F1: compact 행 — "0N0DD.DDDD[타입코드]타입명 면적..." → 숫자 블록 뒤의 합계
    // 예: "01059.37005959.370017.2000..." 에서 "59" / "59.3700"
    //     "02059.3700A59A59.370017.2400..." 에서 "59A" / "59.3700"
    // 행 시작 패턴: 0N0 + 전용면적(DD.DDDD) + 선택적 알파벳 + 타입명
    const rowPattern = /^0\d0(\d{2,3}\.\d{4})\s*([A-Z]?)\s*(\d{2,3}[A-Z]?\d?)\s*\1/gm;
    for (const m of supplySection.matchAll(rowPattern)) {
      const area = parseFloat(m[1]);
      const rawType = m[3]; // "59", "59A", "84B"
      if (area < 10 || area > 300) continue;

      // 같은 줄에서 합계 세대수 추출 — 행 끝 부분의 숫자들
      const lineEnd = supplySection.indexOf('\n', m.index! + m[0].length);
      const restOfLine = supplySection.slice(m.index!, lineEnd > 0 ? lineEnd : undefined);
      // 합계 행이 아닌 데이터 행에서: 마지막 연속 숫자가 총 세대수
      const nums = [...restOfLine.matchAll(/(\d+)/g)].map((n) => parseInt(n[1]));
      // 첫 번째 숫자가 세대수 (합계 컬럼은 보통 행 앞부분에 있음)
      // 실제 패턴에서는 공급대상 행의 세대수를 "합계" 행에서 가져옴
      const typeName = `전용 ${area}㎡ (${rawType}타입)`;
      if (!areaMap.has(rawType)) {
        areaMap.set(rawType, { typeName, area, supply_count: null, price: null });
      }
    }

    // 패턴 F2: "합계" 또는 "합 계" 행 앞의 개별 데이터 행이 없을 때,
    // compact 타입명+면적 직접 매칭 (타입명이 면적과 바로 연결)
    // 예: "59A59.9371" / "84B84.4545" / "134A134.9990"
    if (!areaMap.size) {
      // 공급대상 섹션 내에서만 탐색
      const compactPattern = /(\d{2,3}[A-Z]\d?)(\d{2,3}\.\d{2,4})/g;
      for (const m of supplySection.matchAll(compactPattern)) {
        const rawType = m[1];
        const area = parseFloat(m[2]);
        const areaPrefix = parseInt(rawType);
        if (Math.floor(area) !== areaPrefix) continue;
        if (area < 10 || area > 300) continue;
        if (areaMap.has(rawType)) continue;

        // 같은 줄에서 세대수 추출 시도
        const lineStart = supplySection.lastIndexOf('\n', m.index!) + 1;
        const lineEnd = supplySection.indexOf('\n', m.index! + m[0].length);
        const fullLine = supplySection.slice(lineStart, lineEnd > 0 ? lineEnd : undefined);
        // 합계 세대수: 줄 앞부분의 첫 번째 단독 숫자 (01059... 에서 010 → 라인번호+0)
        // 또는 뒤쪽 숫자열에서 추출
        const trailingNums = fullLine.slice(fullLine.indexOf(m[0]) + m[0].length);
        const allNums = [...trailingNums.matchAll(/\b(\d{1,4})\b/g)]
          .map((n) => parseInt(n[1]))
          .filter((n) => n > 0 && n < 5000);

        const typeName = `전용 ${area}㎡ (${rawType}타입)`;
        areaMap.set(rawType, { typeName, area, supply_count: null, price: null });
      }
    }

    // 패턴 F3: 타입코드 없이 면적만 있는 경우 (단일 타입)
    // 예: "01059.37005959.370017.2000..." 에서 타입코드 없이 "59"만 추출
    if (!areaMap.size) {
      const simplePattern = /0\d0(\d{2,3}\.\d{4})\s*(\d{2,3})\s*\1/g;
      for (const m of supplySection.matchAll(simplePattern)) {
        const area = parseFloat(m[1]);
        const rawType = m[2]; // "59"
        if (area < 10 || area > 300) continue;
        const typeName = `전용 ${area}㎡`;
        if (!areaMap.has(rawType)) {
          areaMap.set(rawType, { typeName, area, supply_count: null, price: null });
        }
      }
    }

    // 패턴 F4: 일반 표 형식 "타입명 세대수" 행 (예: "59A   202", "84B    71")
    // 줄이 "타입명 + 공백 + 1~4자리 숫자"로만 구성된 행에서 세대수 추출
    if (areaMap.size) {
      const typeCountRowPattern = /^(\d{2,3}[A-Za-z가-힣]?\d?)\s+(\d{1,4})\s*$/gm;
      for (const m of supplySection.matchAll(typeCountRowPattern)) {
        const rawType = m[1];
        const count = parseInt(m[2], 10);
        const entry = areaMap.get(rawType);
        if (entry && count > 0 && count <= this.MAX_UNITS) {
          areaMap.set(rawType, { ...entry, supply_count: count });
        }
      }
    }

    // 패턴 F5: "전용 59.37㎡ (59A타입) 202세대" 형식
    if (areaMap.size) {
      const areaTypeCountPattern = /전용\s*(\d{2,3}(?:\.\d{1,4})?)\s*㎡\s*\(?(\d{2,3}[A-Za-z]?\d?)\s*타입\)?\s*(\d{1,4})\s*세대/g;
      for (const m of supplySection.matchAll(areaTypeCountPattern)) {
        const rawType = m[2];
        const count = parseInt(m[3], 10);
        const entry = areaMap.get(rawType);
        if (entry && count > 0 && count <= this.MAX_UNITS) {
          areaMap.set(rawType, { ...entry, supply_count: count });
        }
      }
    }

    // 각 타입 키를 찾은 후 같은 줄 또는 바로 다음 줄에서 세대수 탐색
    if (areaMap.size) {
      const supplyLines = supplySection.split('\n');
      for (const [rawType, entry] of areaMap.entries()) {
        if (entry.supply_count !== null) continue; // 이미 세대수 있음
        for (let i = 0; i < supplyLines.length; i++) {
          const line = supplyLines[i];
          if (!line.includes(rawType)) continue;
          // 같은 줄에서 첫 번째 단독 세대수 숫자 탐색
          const sameLineParts = line.slice(line.indexOf(rawType) + rawType.length);
          const sameLineNums = [...sameLineParts.matchAll(/\b(\d{1,4})\b/g)]
            .map((n) => parseInt(n[1]))
            .filter((n) => n > 0 && n <= this.MAX_UNITS);
          if (sameLineNums.length) {
            areaMap.set(rawType, { ...entry, supply_count: sameLineNums[0] });
            break;
          }
          // 바로 다음 줄에서 세대수 탐색
          if (i + 1 < supplyLines.length) {
            const nextLine = supplyLines[i + 1].trim();
            const nextNum = nextLine.match(/^(\d{1,4})$/);
            if (nextNum) {
              const count = parseInt(nextNum[1], 10);
              if (count > 0 && count <= this.MAX_UNITS) {
                areaMap.set(rawType, { ...entry, supply_count: count });
                break;
              }
            }
          }
        }
      }
    }

    // 세대수를 "합계" 행에서 추출하여 보완
    // (\d{1,6}) — 최대 6자리로 제한하여 가격 등 대형 숫자와 혼동 방지
    if (areaMap.size) {
      const totalRow = supplySection.match(/합\s*계\s*(\d{1,6})/);
      if (totalRow) {
        const totalSupply = parseInt(totalRow[1], 10);
        // 타입이 1개이고 세대수가 합리적인 범위일 때만 할당
        if (totalSupply > 0 && totalSupply <= this.MAX_UNITS && areaMap.size === 1) {
          const key = areaMap.keys().next().value!;
          const entry = areaMap.get(key)!;
          if (entry.supply_count === null) {
            areaMap.set(key, { ...entry, supply_count: totalSupply });
          }
        }
      }
    }
  }

  /**
   * 일반 표 형식 파서 (Phase 1.5)
   * "주택형 | 전용면적 | 공급세대수 | 분양가격" 같은 헤더를 탐지하고
   * 공백/탭으로 구분된 데이터 행에서 주택형·면적·세대수·가격을 동적으로 추출
   */
  private extractFromGeneralTable(text: string, areaMap: Map<string, { typeName: string; area: number; supply_count: number | null; price: number | null }>): void {
    // 헤더 행 탐지 — 주택형 관련 컬럼명이 포함된 줄
    const headerPattern = /(?:주택형|전용면적|공급세대|분양가격|공급금액|타입)/;
    const lines = text.split('\n');
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (headerPattern.test(lines[i]) && lines[i].split(/\s+/).length >= 2) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx < 0) return;

    const headerLine = lines[headerIdx];
    // 헤더 컬럼 순서 파악
    const colOrder: string[] = [];
    if (/주택형|타입/.test(headerLine)) colOrder.push('type');
    if (/전용면적|전용/.test(headerLine)) colOrder.push('area');
    if (/공급세대|세대수/.test(headerLine)) colOrder.push('count');
    if (/분양가격|공급금액/.test(headerLine)) colOrder.push('price');

    if (colOrder.length < 2) return; // 최소 2개 컬럼 필요

    // 데이터 행 파싱 (헤더 이후 최대 50줄)
    for (let i = headerIdx + 1; i < Math.min(headerIdx + 51, lines.length); i++) {
      const line = lines[i].trim();
      if (!line) continue;
      // 데이터 행: 숫자로 시작하거나 타입코드(숫자+알파벳)로 시작
      if (!/^\d/.test(line)) continue;

      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;

      let rawType: string | null = null;
      let area: number | null = null;
      let supplyCount: number | null = null;
      let price: number | null = null;

      // 컬럼 순서에 따라 값 할당
      for (let c = 0; c < Math.min(colOrder.length, parts.length); c++) {
        const col = colOrder[c];
        const val = parts[c];
        if (col === 'type') {
          rawType = val;
        } else if (col === 'area') {
          area = parseFloat(val.replace(/[㎡,]/g, ''));
        } else if (col === 'count') {
          supplyCount = parseInt(val.replace(/,/g, ''));
        } else if (col === 'price') {
          price = parseInt(val.replace(/,/g, ''));
          // 천원 단위 변환이 필요한 경우 (3~4자리,3자리 형식)
          if (price && price < 100_000) price = price * 1000;
        }
      }

      // 타입명 없으면 면적으로 타입 추론
      if (!rawType && area) rawType = String(Math.floor(area));
      if (!area && rawType) area = parseFloat(rawType);
      if (!rawType || !area) continue;
      if (area < 10 || area > 300) continue;
      if (supplyCount !== null && (supplyCount <= 0 || supplyCount > this.MAX_UNITS)) supplyCount = null;
      if (price !== null && (price < 10_000_000 || price > 20_000_000_000)) price = null;

      const key = rawType;
      if (!areaMap.has(key)) {
        const typeName = /[A-Za-z가-힣]/.test(rawType.replace(/^\d+/, ''))
          ? `전용 ${area}㎡ (${rawType}타입)`
          : `전용 ${area}㎡`;
        areaMap.set(key, { typeName, area, supply_count: supplyCount, price });
      }
    }

    if (areaMap.size) {
      this.logger.log(`extractFromGeneralTable: ${areaMap.size}개 타입 추출`);
    }
  }

  /**
   * 한국어 가격 문자열 → 원 단위 변환
   * 지원 형식: "3억 5,200만원", "3억 5200만원", "35,200만원", "352,000,000원"
   */
  private parseKoreanPrice(s: string): number | null {
    // 패턴 1: N억 [N,NNN]만원
    const m1 = s.match(/(\d+)\s*억\s*(?:([0-9,]+)\s*만\s*)?원/);
    if (m1) {
      const uk = parseInt(m1[1]) * 100_000_000;
      const man = m1[2] ? parseInt(m1[2].replace(/,/g, '')) * 10_000 : 0;
      return uk + man;
    }
    // 패턴 2: N,NNN만원
    const m2 = s.match(/([0-9,]+)\s*만\s*원/);
    if (m2) return parseInt(m2[1].replace(/,/g, '')) * 10_000;
    return null;
  }

  /**
   * 자연어 패턴에서 타입/면적/세대수/가격 추출
   * 예: "59A형 202세대", "전용 84㎡ 150세대", "84B타입 50세대 5억 3천만원"
   * 또는 분양가 "N억 N천만원" → 원 단위 변환
   */
  private extractFromNaturalLanguage(text: string, areaMap: Map<string, { typeName: string; area: number; supply_count: number | null; price: number | null }>): void {
    // 패턴 A: "59A형 202세대" / "84B타입 50세대" / 소문자·한글 타입명 포함
    const typeCountPattern = /(\d{2,3}[A-Za-z가-힣]?\d?)\s*(?:형|타입|㎡형|호)\s*(\d{1,4})\s*세대/g;
    for (const m of text.matchAll(typeCountPattern)) {
      const rawType = m[1];
      const supplyCount = parseInt(m[2]);
      const area = parseFloat(rawType);
      if (area < 10 || area > 300) continue;
      if (supplyCount <= 0 || supplyCount > this.MAX_UNITS) continue;
      const typeName = `전용 ${area}㎡ (${rawType}타입)`;
      if (!areaMap.has(rawType)) {
        areaMap.set(rawType, { typeName, area, supply_count: supplyCount, price: null });
      }
    }

    // 패턴 B: "전용 59㎡ 202세대" / "전용59.37㎡ 50세대"
    const areaCountPattern = /전용\s*(\d{2,3}(?:\.\d{1,4})?)\s*㎡\s*(?:형\s*)?(\d{1,4})\s*세대/g;
    for (const m of text.matchAll(areaCountPattern)) {
      const area = parseFloat(m[1]);
      const supplyCount = parseInt(m[2]);
      if (area < 10 || area > 300) continue;
      if (supplyCount <= 0 || supplyCount > this.MAX_UNITS) continue;
      const key = m[1];
      const typeName = `전용 ${area}㎡`;
      if (!areaMap.has(key)) {
        areaMap.set(key, { typeName, area, supply_count: supplyCount, price: null });
      }
    }

    // 패턴 C: 가격 보완 — parseKoreanPrice를 활용한 확장 가격 패턴
    // 주택형과 같은 줄에 가격이 있는 경우에 가격 보완
    const priceLinePattern = /(\d{2,3}[A-Z]?\d?)\s*(?:형|타입)?[^\n]{0,60}/g;
    for (const m of text.matchAll(priceLinePattern)) {
      const rawType = m[1];
      const existing = areaMap.get(rawType);
      if (!existing || existing.price !== null) continue;
      const price = this.parseKoreanPrice(m[0]);
      if (price !== null && price >= 10_000_000 && price <= 5_000_000_000) {
        areaMap.set(rawType, { ...existing, price });
      }
    }

    if (areaMap.size) {
      this.logger.log(`extractFromNaturalLanguage: ${areaMap.size}개 타입 추출`);
    }
  }

  /**
   * 공급금액 및 납부일정 테이블에서 주택형별 대표가격 추출
   * 층별 가격 테이블에서 각 주택형의 최저가를 대표가격으로 사용
   *
   * 타입 헤더 형식:
   * 1) "59A202" — 타입명(59A) + 세대수(202) 독립 줄
   * 2) "059.3700A59A47" — compact 공급대상 행 반복 (0+면적+타입코드+타입명+세대수)
   * 3) "84B1106동..." — 타입명+세대수+가격 데이터가 한 줄에 연결 (세대수 1인 경우)
   */
  private extractPricesFromPaymentTable(text: string, areaMap: Map<string, { typeName: string; area: number; supply_count: number | null; price: number | null }>): void {
    // 키워드 배열로 확장 — 가장 먼저 발견된 위치 사용
    const payKeywords = ['공급금액 및 납부일정', '공급금액', '분양금액', '납부일정', '공급가격', '분양가격표'];
    let payIdx = -1;
    for (const kw of payKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) { payIdx = idx; break; }
    }
    if (payIdx < 0) return;
    const paySection = text.slice(payIdx, payIdx + 20000);

    const typeHeaders: Array<{ type: string; startIdx: number; supplyCount: number }> = [];

    // 형식 1: "타입명+세대수" 독립 줄 (예: "59A202", "59B71", "84B1")
    // 타입명: 2-3자리 숫자 + 알파벳 1자 (59A, 84B 등)
    // 세대수: 나머지 숫자
    for (const m of paySection.matchAll(/^(\d{2,3}[A-Z])(\d{1,4})\s*$/gm)) {
      typeHeaders.push({ type: m[1], startIdx: m.index!, supplyCount: parseInt(m[2]) });
    }

    // 형식 2: compact 공급대상 행 반복
    // 예: "059.3700A59A47" → 0 + 59.3700 + A + 59A + 47(세대수)
    //     "059.3700592"   → 0 + 59.3700 + (없음) + 59 + 2(세대수)
    if (!typeHeaders.length) {
      for (const m of paySection.matchAll(/^0(\d{2,3}\.\d{4})\s*([A-Z]?)(\d{2,3}[A-Z]?\d?)(\d{2,3}\.\d{4})/gm)) {
        const rawType = m[3]; // "59A", "59C", "59"
        // compact 행에서 세대수는 반복면적 이후의 숫자열 마지막
        const lineEnd = paySection.indexOf('\n', m.index! + m[0].length);
        const restOfLine = paySection.slice(m.index!, lineEnd > 0 ? lineEnd : undefined);
        const lastNums = restOfLine.match(/(\d+)\s*$/);
        const supplyCount = lastNums ? parseInt(lastNums[1]) : 0;
        if (!typeHeaders.find((h) => h.type === rawType)) {
          typeHeaders.push({ type: rawType, startIdx: m.index!, supplyCount });
        }
      }
    }

    // 형식 3: 타입명 없이 숫자 타입 + 세대수 (예: "592")
    if (!typeHeaders.length) {
      for (const m of paySection.matchAll(/^(\d{2,3})\s+(\d{1,4})\s*$/gm)) {
        const area = parseInt(m[1]);
        if (area >= 10 && area <= 300) {
          typeHeaders.push({ type: m[1], startIdx: m.index!, supplyCount: parseInt(m[2]) });
        }
      }
    }

    if (!typeHeaders.length) return;

    // 각 타입 블록에서 가격 추출 (최저가 = 대표가격)
    for (let i = 0; i < typeHeaders.length; i++) {
      const header = typeHeaders[i];
      const nextStart = (i + 1 < typeHeaders.length) ? typeHeaders[i + 1].startIdx : Math.min(header.startIdx + 5000, paySection.length);
      const block = paySection.slice(header.startIdx, nextStart);

      // 가격 패턴: "NNN,NNN,NNN" (억 단위 — "계" 컬럼)
      // \b 대신 lookahead/lookbehind로 숫자 경계 체크 (compact PDF 대응, 10억 이상 포함)
      const prices: number[] = [];
      for (const pm of block.matchAll(/(?<!\d)(\d{1,4},\d{3},\d{3})(?!\d)/g)) {
        const price = parseInt(pm[1].replace(/,/g, ''));
        if (price >= 30_000_000 && price <= 20_000_000_000) {
          prices.push(price);
        }
      }

      if (prices.length) {
        const minPrice = Math.min(...prices);
        const key = header.type;
        const existing = areaMap.get(key);
        if (existing) {
          areaMap.set(key, { ...existing, price: minPrice, supply_count: existing.supply_count ?? header.supplyCount });
        } else {
          const area = parseInt(key);
          if (area >= 10 && area <= 300) {
            const typeName = /[A-Z]/.test(key) ? `전용 ${area}㎡ (${key}타입)` : `전용 ${area}㎡`;
            areaMap.set(key, { typeName, area, supply_count: header.supplyCount, price: minPrice });
          }
        }
      }
    }
  }

  /**
   * 가격 전용 섹션에서 독립적으로 타입/면적/가격 추출 (공급대상 테이블 파싱 실패 시 fallback)
   */
  private extractFromPriceSection(text: string, areaMap: Map<string, { typeName: string; area: number; supply_count: number | null; price: number | null }>): void {
    // 섹션 찾기
    let section = '';

    // 방법 A: 단독 헤딩 "추정분양가격" / "분양가격" / 확장 키워드
    const headings = ['추정분양가격', '분양가격', '분양가격표', '공급금액표', '주택형별 가격'];
    outer: for (const heading of headings) {
      let searchFrom = 0;
      while (true) {
        const idx = text.indexOf(heading, searchFrom);
        if (idx < 0) break;
        const nextChar = text[idx + heading.length];
        if (nextChar === '\n' || nextChar === '\r' || nextChar === undefined) {
          const candidate = text.slice(idx, idx + 3000);
          const firstPart = candidate.slice(0, 100);
          const digitCount = (firstPart.match(/\d/g) ?? []).length;
          if (digitCount < 20) { searchFrom = idx + 1; continue; }
          section = candidate;
          break outer;
        }
        searchFrom = idx + 1;
      }
    }

    // 방법 B: "주택형별 분양가격" / 확장 키워드
    if (!section) {
      const m = text.match(/주택형별\s*(?:분양가격|공급금액|가격)[\s\S]{0,3000}/);
      if (m) section = m[0].slice(0, 3000);
    }

    // 방법 C: "공급금액 및 납부일정" / "공급금액" / "분양금액" 섹션 — 키워드 배열
    if (!section) {
      const sectionKeywords = ['공급금액 및 납부일정', '공급금액', '분양금액', '납부일정', '공급가격', '분양가격표'];
      for (const kw of sectionKeywords) {
        const idx = text.indexOf(kw);
        if (idx >= 0) { section = text.slice(idx, idx + 5000); break; }
      }
    }

    if (!section) return;

    // 행 패턴 A — LH 공공분양 compact format (2~3자리 면적 prefix 지원)
    const patternA = /^(\d{2,3})\d{1,3}(\d{1,4})\s+[\d \-]+?([\d]{2,4},\d{3})(?:\s|$)/gm;
    for (const m of section.matchAll(patternA)) {
      const area = parseInt(m[1], 10);
      const supplyCount = parseInt(m[2], 10);
      const price = parseInt(m[3].replace(/,/g, ''), 10) * 1000;
      if (area < 10 || area > 300) continue;
      if (supplyCount <= 0 || supplyCount > this.MAX_UNITS) continue;
      const key = String(area);
      const existing = areaMap.get(key);
      if (existing) {
        const merged = (existing.supply_count ?? 0) + supplyCount;
        areaMap.set(key, { ...existing, supply_count: merged <= this.MAX_UNITS ? merged : existing.supply_count });
      } else {
        areaMap.set(key, { typeName: `전용 ${area}㎡`, area, supply_count: supplyCount, price });
      }
    }

    // 행 패턴 B — 민간분양 소수점 면적
    if (!areaMap.size) {
      const patternB = /(\d{2,3})\.(\d{2,4})\s+[\d.]+\s+(\d{1,4})\s+[\d,]+?\s+([\d]{3,4},\d{3})/gm;
      for (const m of section.matchAll(patternB)) {
        const area = parseFloat(`${m[1]}.${m[2]}`);
        const supplyCount = parseInt(m[3]);
        const price = parseInt(m[4].replace(/,/g, '')) * 1000;
        const key = `${m[1]}.${m[2]}`;
        if (!areaMap.has(key)) {
          areaMap.set(key, { typeName: `전용 ${area}㎡`, area, supply_count: supplyCount, price });
        }
      }
    }

    // 행 패턴 C — 민간분양 소수점 면적 (㎡ 포함)
    if (!areaMap.size) {
      const patternC = /(\d{2,3}\.\d{2,4})㎡[^\n]{0,80}?(\d{1,4})세대[^\n]{0,60}?([\d]{3,4},\d{3})/gm;
      for (const m of section.matchAll(patternC)) {
        const area = parseFloat(m[1]);
        const supplyCount = parseInt(m[2]);
        const price = parseInt(m[3].replace(/,/g, '')) * 1000;
        if (!areaMap.has(m[1])) {
          areaMap.set(m[1], { typeName: `전용 ${area}㎡`, area, supply_count: supplyCount, price });
        }
      }
    }

    // 행 패턴 D — 민간분양 주택형 이름 + 소수점 면적
    if (!areaMap.size) {
      const patternD = /\b(\d{2,3}[A-Za-z]\w{0,3})\s+(\d{2,3}\.\d{2,4})\s+[\d.]+\s+(\d{1,4})\s+([\d]{3,4},\d{3})/gm;
      for (const m of section.matchAll(patternD)) {
        const rawType = m[1];
        const area = parseFloat(m[2]);
        const supplyCount = parseInt(m[3]);
        const price = parseInt(m[4].replace(/,/g, '')) * 1000;
        const existing = areaMap.get(rawType);
        if (existing) {
          areaMap.set(rawType, { ...existing, supply_count: (existing.supply_count ?? 0) + supplyCount });
        } else {
          areaMap.set(rawType, { typeName: `전용 ${area}㎡`, area, supply_count: supplyCount, price });
        }
      }
    }

    // 행 패턴 E — 타입명+가격 연결 형식
    if (!areaMap.size) {
      const patternE = /^(\d{2,3}?(?:[A-Za-z]\w{0,2})?)\s*(?=\d{1,2},\d{3},\d{3})(\d{1,2},\d{3},\d{3})(?:\s|$)/gm;
      for (const m of section.matchAll(patternE)) {
        const rawType = m[1];
        const area = parseInt(rawType);
        const price = parseInt(m[2].replace(/,/g, ''));
        const letter = rawType.replace(/^\d+/, '');
        const typeName = letter ? `전용 ${area}㎡ (${rawType}타입)` : `전용 ${area}㎡`;
        if (!areaMap.has(rawType)) {
          areaMap.set(rawType, { typeName, area, supply_count: null, price });
        }
      }
    }

    // 행 패턴 F — "N억 N천만원" 자연어 가격 (기존 패턴 실패 시 fallback)
    if (!areaMap.size) {
      // 예: "전용 59㎡ : 3억 5천만원", "59A형: 4억 2천만원 ~ 5억", "35,200만원"
      const naturalPriceLinePattern = /(?:전용\s*)?(\d{2,3}(?:\.\d{1,4})?)\s*(?:㎡|[A-Z]형|형|타입)?[^\n]{0,60}/g;
      for (const m of section.matchAll(naturalPriceLinePattern)) {
        const areaRaw = m[1];
        const area = parseFloat(areaRaw);
        if (area < 10 || area > 300) continue;
        const price = this.parseKoreanPrice(m[0]);
        if (price === null || price < 10_000_000 || price > 5_000_000_000) continue;
        const key = areaRaw;
        if (!areaMap.has(key)) {
          areaMap.set(key, { typeName: `전용 ${area}㎡`, area, supply_count: null, price });
        }
      }
    }
  }

  // ── LLM 검증: 파싱 결과 vs rawText 비교 ────────────────────────────────────
  private async verifyParsedData(
    rawText: string,
    parsed: Omit<ParsedAnnouncementDto, 'summary_text' | 'structured_summary'>,
  ): Promise<Omit<ParsedAnnouncementDto, 'summary_text' | 'structured_summary'>> {
    // rawText 앞부분 + 일정/가격 관련 섹션 추출
    const lines = rawText.split('\n').filter((l) => l.trim().length >= 5);
    const intro = lines.slice(0, 80).join('\n').slice(0, 3000);

    const parsedJson = JSON.stringify({
      name: parsed.name,
      location: parsed.location,
      total_units: parsed.total_units,
      apply_start_date: parsed.apply_start_date,
      apply_end_date: parsed.apply_end_date,
      move_in_date: parsed.move_in_date,
      unit_types_count: parsed.unit_types?.length ?? 0,
    }, null, 2);

    const prompt = `당신은 한국 청약공고 데이터 검증 전문가입니다.
아래 [원본 텍스트]에서 추출한 [파싱 결과]를 검증하세요.

## 검증 항목
1. name: 공고 제목이 맞는지 (단지명 + "입주자모집공고" 형식)
2. location: 실제 공급위치와 일치하는지
3. total_units: 총 공급 세대수가 맞는지
4. apply_start_date: 청약 접수 시작일이 맞는지 (특별공급 접수일 기준)
5. apply_end_date: 청약 접수 마감일이 맞는지 (2순위 접수일 기준)
6. move_in_date: 입주 예정일이 맞는지

## 응답 규칙
- 반드시 JSON만 응답하세요. 다른 텍스트 없이 JSON만 출력하세요.
- 수정이 필요한 필드만 포함하세요. 정확한 필드는 포함하지 마세요.
- 수정할 필드가 없으면 빈 객체 {} 를 반환하세요.
- 날짜는 YYYY-MM-DD 형식으로 작성하세요.

## 응답 예시
수정 필요한 경우: {"apply_start_date":"2026-01-05","total_units":279}
수정 없는 경우: {}

[파싱 결과]
${parsedJson}

[원본 텍스트]
${intro}`;

    const response = await axios.post(
      `${this.baseUrl}/api/generate`,
      { model: this.model, prompt, stream: false },
      { timeout: this.timeout },
    );
    const raw = (response.data?.response ?? '').trim();

    // JSON 파싱 시도
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      this.logger.log('LLM 검증: 수정 사항 없음 (JSON 미감지)');
      return parsed;
    }

    try {
      const corrections = JSON.parse(jsonMatch[0]);
      const keys = Object.keys(corrections);
      if (!keys.length) {
        this.logger.log('LLM 검증: 수정 사항 없음');
        return parsed;
      }

      this.logger.log(`LLM 검증: ${keys.join(', ')} 교정됨`);
      const result = { ...parsed };

      // 허용된 필드만 교정 적용
      if (corrections.name && typeof corrections.name === 'string') result.name = corrections.name;
      if (corrections.location && typeof corrections.location === 'string') result.location = corrections.location;
      if (corrections.total_units != null) result.total_units = Number(corrections.total_units) || result.total_units;
      if (corrections.apply_start_date && /^\d{4}-\d{2}-\d{2}$/.test(corrections.apply_start_date)) {
        result.apply_start_date = corrections.apply_start_date;
      }
      if (corrections.apply_end_date && /^\d{4}-\d{2}-\d{2}$/.test(corrections.apply_end_date)) {
        result.apply_end_date = corrections.apply_end_date;
      }
      if (corrections.move_in_date && /^\d{4}-\d{2}-\d{2}$/.test(corrections.move_in_date)) {
        result.move_in_date = corrections.move_in_date;
      }

      return result;
    } catch {
      this.logger.warn(`LLM 검증: JSON 파싱 실패 — ${raw.slice(0, 100)}`);
      return parsed;
    }
  }

  // ── LLM 요약 생성 (자연어 단락) ─────────────────────────────────────────────
  private async generateSummary(
    rawText: string,
    parsed: Omit<ParsedAnnouncementDto, 'summary_text' | 'structured_summary'>,
  ): Promise<string | null> {
    const lines = rawText.split('\n').map((l) => l.trim()).filter((l) => l.length >= 5);

    // 앞부분 30줄 (800자 이내) — 컨텍스트 최소화
    const intro = lines.slice(0, 30).join('\n').slice(0, 800);

    // 핵심 섹션 1개씩만 추출
    const pickSection = (keywords: string[], maxLen = 300): string => {
      for (const kw of keywords) {
        const idx = rawText.indexOf(kw);
        if (idx >= 0) return rawText.slice(idx, idx + maxLen);
      }
      return '';
    };
    const qualText    = pickSection(['1순위', '가점', '무주택', '청약자격'], 400);
    const specialText = pickSection(['특별공급', '신혼부부', '생애최초'], 300);

    // 파싱 정형 데이터 (핵심만)
    const fmt = (p: number | null) => p ? `${Math.round(p / 10000)}만원` : '-';
    const unitInfo = parsed.unit_types.slice(0, 3)
      .map((u) => `${u.type_name ?? '?'}(${u.area ?? '?'}㎡,${fmt(u.price)})`)
      .join(' ');

    const ctx = [
      `공고명:${parsed.name ?? '-'} 위치:${parsed.location ?? '-'}`,
      `세대수:${parsed.total_units ?? '-'} 분양가:${fmt(parsed.price_min)}~${fmt(parsed.price_max)}`,
      `청약:${parsed.apply_start_date ?? '-'}~${parsed.apply_end_date ?? '-'} 입주:${parsed.move_in_date ?? '-'}`,
      `주택형:${unitInfo || '-'}`,
    ].join('\n');

    const prompt = `당신은 한국 청약공고 분석 전문가입니다. 아래 공고 정보를 바탕으로 청약 신청자를 위한 분석 요약문을 작성하세요.

[작성 규칙]
- 한국어 자연어 문장으로 작성 (JSON 금지)
- 4개 단락 구성:
  1단락: 공고 개요 (단지명, 위치, 세대수, 공급유형, 청약기간)
  2단락: 청약 일정 상세 (특별공급/1순위/2순위/당첨발표일, 없으면 생략)
  3단락: 당첨 유리 조건 (가점제/추첨제 비율, 1순위 자격, 특공 항목)
  4단락: 주의사항 (계약금, 전매제한, 자격 검증 등, 없으면 생략)
- 실제 데이터에 있는 내용만 작성. 모르면 해당 항목 생략
- 불릿(-) 사용 가능
- 200~400자 분량

[공고 정보]
${ctx}

[원문 발췌]
${intro}
${qualText}
${specialText}`;

    this.logger.debug(`generateSummary 프롬프트 길이: ${prompt.length}자`);

    const response = await axios.post(
      `${this.baseUrl}/api/generate`,
      { model: this.model, prompt, stream: false },
      { timeout: this.timeout },
    );
    const raw = (response.data?.response ?? '').trim();
    this.logger.debug(`LLM 요약 생성 완료 (${raw.length}자)`);

    if (!raw || raw.length < 20) {
      this.logger.warn(`요약 너무 짧음: "${raw}"`);
      return null;
    }

    // 리터럴 \n (백슬래시+n) → 실제 개행 문자로 변환
    const normalized = raw
      .replace(/\\n/g, '\n')   // 리터럴 \n → 실제 newline
      .replace(/\r\n/g, '\n')  // Windows CRLF → LF
      .replace(/\r/g, '\n')    // CR → LF
      .trim();

    return normalized;
  }

  // ── A4. 전매제한 기간 추출 ────────────────────────────────────────────────
  private extractTransferRestriction(text: string): string | null {
    // 패턴 1: "전매행위 제한기간" 근처 텍스트
    const restrictPat1 = /전매행위\s*제한기간[^\n]{0,100}/;
    const m1 = text.match(restrictPat1);
    if (m1) {
      const line = m1[0];
      // 기간 숫자 추출 (N년)
      const yearMatch = line.match(/(\d+)\s*년/);
      if (yearMatch) {
        // "소유권이전등기" 포함 여부 확인
        if (/소유권\s*이전\s*등기/.test(line)) {
          return `소유권이전등기일부터 ${yearMatch[1]}년`;
        }
        return `${yearMatch[1]}년`;
      }
      // "전매 가능" 또는 "제한 없음" 패턴
      if (/전매\s*가능|제한\s*없음|해당\s*없음/.test(line)) {
        return '전매제한 없음';
      }
    }

    // 패턴 2: "전매제한" 근처 "N년" / "소유권이전등기 N년"
    const restrictPat2 = /전매\s*제한[^\n]{0,120}/g;
    for (const m of text.matchAll(restrictPat2)) {
      const line = m[0];
      if (/전매\s*가능|제한\s*없음|해당\s*없음/.test(line)) return '전매제한 없음';
      // "소유권이전등기일부터 N년"
      const ownershipMatch = line.match(/소유권\s*이전\s*등기[^\n]{0,30}?(\d+)\s*년/);
      if (ownershipMatch) return `소유권이전등기일부터 ${ownershipMatch[1]}년`;
      // 단순 N년
      const yearMatch = line.match(/(\d+)\s*년/);
      if (yearMatch) return `${yearMatch[1]}년`;
    }

    // 패턴 3: "전매 가능" → "전매제한 없음"
    if (/전매\s*가능/.test(text)) return '전매제한 없음';

    // 패턴 4: 수도권 규제지역 언급 + 전매 관련
    const regulatedPat = /수도권\s*(?:규제지역|투기과열지구|조정대상지역)[^\n]{0,100}?(\d+)\s*년/;
    const regMatch = text.match(regulatedPat);
    if (regMatch) return `${regMatch[1]}년 (수도권 규제지역)`;

    return null;
  }

  // ── A5. 거주지역 제한 추출 ────────────────────────────────────────────────
  private extractResidenceRequirement(text: string): string | null {
    // 패턴 1: "거주요건" / "거주지역" 근처 텍스트
    const residenceKeywords = ['거주요건', '거주지역', '거주 요건', '거주 지역'];
    for (const kw of residenceKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) {
        const snippet = text.slice(idx, idx + 200);
        // 구체적인 거주 조건 추출
        const specificMatch = snippet.match(
          /(?:해당\s*지역|해당\s*시[··.]\s*도|수도권|[가-힣]+(?:특별시|광역시|특별자치시|도|시|군|구))[^\n]{0,80}?(?:이상|계속)\s*거주/
        );
        if (specificMatch) return specificMatch[0].replace(/\s+/g, ' ').trim().slice(0, 100);
        const yearMatch = snippet.match(/(\d+)\s*년\s*이상[^\n]{0,50}?거주/);
        if (yearMatch) return yearMatch[0].replace(/\s+/g, ' ').trim().slice(0, 100);
        const simpleMatch = snippet.match(/(?:해당\s*지역|해당\s*시[··.]\s*도|수도권)[^\n]{0,60}/);
        if (simpleMatch) return simpleMatch[0].replace(/\s+/g, ' ').trim().slice(0, 100);
      }
    }

    // 패턴 2: "1순위" 근처 "거주" 조건
    const rank1Idx = text.indexOf('1순위');
    if (rank1Idx >= 0) {
      const zone = text.slice(rank1Idx, rank1Idx + 500);
      const residenceInRank1 = zone.match(
        /(?:해당\s*(?:지역|시[··.]도)|수도권|[가-힣]+(?:특별시|광역시|도))[^\n]{0,60}?(?:\d+년\s*이상|계속)\s*거주/
      );
      if (residenceInRank1) return residenceInRank1[0].replace(/\s+/g, ' ').trim().slice(0, 100);
    }

    // 패턴 3: "N년 이상 계속 거주" / "거주기간 N년"
    const continuousPat = /(\d+)\s*년\s*이상\s*(?:계속\s*)?거주/;
    const contMatch = text.match(continuousPat);
    if (contMatch) return contMatch[0].replace(/\s+/g, ' ').trim();

    // 패턴 4: "해당 지역" / "해당 시·도" 거주
    const regionPat = /(?:해당\s*지역|해당\s*시[··.]\s*도)\s*거주자/;
    if (regionPat.test(text)) return '해당 지역 거주자';

    return null;
  }

  // ── A6. 소득/자산 기준 추출 ────────────────────────────────────────────────
  private extractIncomeRequirement(text: string): string | null {
    const results: string[] = [];

    // 패턴 1: "소득기준" / "소득요건" / "월평균소득" 근처
    const incomeKeywords = ['소득기준', '소득요건', '월평균소득', '도시근로자'];
    for (const kw of incomeKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) {
        const snippet = text.slice(Math.max(0, idx - 20), idx + 200);
        // 도시근로자 평균소득 N%
        const urbanMatch = snippet.match(/도시근로자[^\n]{0,50}?평균\s*소득[^\n]{0,50}?(\d+)\s*%/);
        if (urbanMatch) {
          results.push(`도시근로자 평균소득 ${urbanMatch[1]}% 이하`);
          break;
        }
        // 월평균소득 N원
        const monthlyMatch = snippet.match(/월\s*평균\s*소득[^\n]{0,50}?(\d[\d,]*)\s*원/);
        if (monthlyMatch) {
          results.push(`월평균소득 ${monthlyMatch[1]}원 이하`);
          break;
        }
      }
    }

    // 패턴 2: "자산기준" / "총자산" / "부동산" 자산 한도
    const assetKeywords = ['자산기준', '총자산', '부동산 자산', '자동차'];
    for (const kw of assetKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) {
        const snippet = text.slice(idx, idx + 150);
        const assetMatch = snippet.match(/(?:총자산|부동산)[^\n]{0,30}?(\d+)\s*억[^\n]{0,20}?이하/);
        if (assetMatch) {
          results.push(assetMatch[0].replace(/\s+/g, ' ').trim().slice(0, 80));
          break;
        }
        const assetManMatch = snippet.match(/(?:총자산|부동산|자동차)[^\n]{0,30}?(\d[\d,]*)\s*만\s*원[^\n]{0,20}?이하/);
        if (assetManMatch) {
          results.push(assetManMatch[0].replace(/\s+/g, ' ').trim().slice(0, 80));
          break;
        }
      }
    }

    if (!results.length) return null;
    return results.slice(0, 2).join(' / ').slice(0, 300);
  }

  // ── A7. 납부 일정 추출 ────────────────────────────────────────────────────
  private extractPaymentSchedule(text: string): { deposit?: string; interim?: string; balance?: string } | null {
    const result: { deposit?: string; interim?: string; balance?: string } = {};

    // 납부일정 섹션 탐색
    const schedKeywords = ['납부일정', '대금납부', '계약금', '중도금', '잔금'];
    let section = text;
    for (const kw of schedKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) {
        section = text.slice(Math.max(0, idx - 50), idx + 1000);
        break;
      }
    }

    // 계약금 패턴
    const depositPatterns = [
      /계약금\s*[:：]?\s*(\d+)\s*%[^\n]{0,60}/,
      /계약금[^\n]{0,80}?(\d+)\s*%/,
    ];
    for (const pat of depositPatterns) {
      const m = section.match(pat);
      if (m) {
        let val = `계약금 ${m[1]}%`;
        // 날짜 포함 여부 확인
        const dateMatch = m[0].match(/(\d{4}[.\-]\d{2}[.\-]\d{2})/);
        if (dateMatch) val += ` (${dateMatch[1]})`;
        else {
          const contextMatch = m[0].match(/계약\s*시|계약\s*체결/);
          if (contextMatch) val += ' (계약 시)';
        }
        result.deposit = val;
        break;
      }
    }

    // 중도금 패턴
    const interimPatterns = [
      /중도금\s*[:：]?\s*(\d+)\s*%[^\n]{0,80}/,
      /중도금[^\n]{0,100}/,
    ];
    for (const pat of interimPatterns) {
      const m = section.match(pat);
      if (m) {
        let val = m[0].replace(/\s+/g, ' ').trim();
        // 퍼센트 추출
        const pctMatch = m[0].match(/(\d+)\s*%/);
        if (pctMatch) {
          val = `중도금 ${pctMatch[1]}%`;
          // 횟수 추출
          const countMatch = m[0].match(/(\d+)\s*회/);
          if (countMatch) val += ` (${countMatch[1]}회 분할)`;
          // 날짜 추출
          const dateMatch = m[0].match(/(\d{4}[.\-]\d{2}[.\-]\d{2})/);
          if (dateMatch) val += ` (${dateMatch[1]})`;
        }
        result.interim = val.slice(0, 80);
        break;
      }
    }

    // 잔금 패턴
    const balancePatterns = [
      /잔금\s*[:：]?\s*(\d+)\s*%[^\n]{0,80}/,
      /잔금[^\n]{0,100}/,
    ];
    for (const pat of balancePatterns) {
      const m = section.match(pat);
      if (m) {
        let val = m[0].replace(/\s+/g, ' ').trim();
        const pctMatch = m[0].match(/(\d+)\s*%/);
        if (pctMatch) {
          val = `잔금 ${pctMatch[1]}%`;
          const dateMatch = m[0].match(/(\d{4}[.\-]\d{2}[.\-]\d{2})/);
          if (dateMatch) val += ` (${dateMatch[1]})`;
          else if (/입주\s*시/.test(m[0])) val += ' (입주 시)';
        }
        result.balance = val.slice(0, 80);
        break;
      }
    }

    const hasAny = result.deposit || result.interim || result.balance;
    return hasAny ? result : null;
  }

  // ── A8. 시공사 추출 ───────────────────────────────────────────────────────
  private extractConstructor(text: string): string | null {
    // 패턴 1: "시공 XXX / 시공 YYY" 중 시공 파트 (시행 구분)
    const splitPat = /시행\s*[:：]?\s*[^\n/]{2,30}\s*[/／]\s*시공\s*[:：]?\s*([^\n/,()]{2,30}?)(?:\s*[(\[/]|\s*$|\n)/;
    const splitMatch = text.match(splitPat);
    if (splitMatch) return splitMatch[1].trim();

    // 패턴 2: "시공사" / "시공자" 근처 회사명
    const constructorPatterns = [
      /시\s*공\s*사\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /시\s*공\s*자\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
      /시\s*공\s*[:：]\s*([^\n,()]{2,30}?)(?:\s*[(\[]|\s*$|\n)/,
    ];
    for (const pat of constructorPatterns) {
      const m = text.match(pat);
      if (m) {
        const candidate = m[1].trim();
        if (candidate.length >= 2) return candidate;
      }
    }

    // 패턴 3: 건설사 목록에서 시공사 탐색 (extractDeveloper의 건설사 목록 활용)
    // 단, 시행사와 구분하기 위해 "시공" 키워드 근처에 있는 경우만 인정
    const constructorKeywords = [
      'HDC현대산업개발', '현대건설', '현대엔지니어링',
      '대우건설', 'DL이앤씨', 'DL건설', 'GS건설',
      '롯데건설', '포스코이앤씨', '포스코건설',
      '호반건설', '태영건설', '한화건설',
      'SK에코플랜트', '삼성물산', '코오롱글로벌',
      'KCC건설', '금호건설', '한신공영',
      '우미건설', '계룡건설', '신동아건설',
      '동부건설', '쌍용건설', '한양',
    ];
    // "시공" 키워드 위치 기준으로 주변 200자 내에서 건설사 탐색
    const constructorIdx = text.search(/시공\s*사?/);
    if (constructorIdx >= 0) {
      const zone = text.slice(Math.max(0, constructorIdx - 50), constructorIdx + 200);
      for (const name of constructorKeywords) {
        if (zone.includes(name)) return name;
      }
    }

    return null;
  }

  // ── A10. 발코니 확장 추출 ─────────────────────────────────────────────────
  extractBalconyExpansion(text: string): { available: boolean; cost?: string } | null {
    // 발코니 관련 섹션 탐색 (키워드 앞뒤 500자)
    const balconyIdx = text.search(/발코니\s*확장|발코니확장/);
    if (balconyIdx < 0) {
      // 추가 탐색: "확장형" / "비확장형" 키워드
      if (/확장형|비확장형/.test(text)) {
        return { available: true };
      }
      return null;
    }

    const section = text.slice(Math.max(0, balconyIdx - 100), balconyIdx + 1000);

    // 무상 확장
    if (/발코니\s*무상\s*확장|무상\s*확장/.test(section)) {
      return { available: true, cost: '무상확장' };
    }

    // 발코니 확장 포함 / 기본 포함
    if (/발코니\s*확장\s*포함|확장\s*포함/.test(section)) {
      return { available: true, cost: '포함' };
    }

    // 확장 불가
    if (/발코니\s*확장\s*불가|확장\s*불가/.test(section)) {
      return { available: false };
    }

    // 타입별 비용 추출 (예: "59A 1,500만원", "84B: 1,800만원")
    const typeCosts: string[] = [];
    const typeCostPattern = /(\d{2,3}[A-Za-z가-힣]?\d?)\s*[:：]?\s*(\d[\d,]*)\s*만\s*원/g;
    for (const m of section.matchAll(typeCostPattern)) {
      typeCosts.push(`${m[1]}: ${m[2]}만원`);
    }

    // 일반 금액 패턴 (억+만원, 만원 단위)
    const generalCostPatterns = [
      /발코니\s*확장비[^\n]{0,60}/,
      /확장\s*비용[^\n]{0,60}/,
      /발코니\s*확장[^\n]{0,80}/,
    ];

    let costText: string | undefined;

    if (typeCosts.length > 0) {
      costText = typeCosts.join(', ');
    } else {
      for (const pat of generalCostPatterns) {
        const m = section.match(pat);
        if (m) {
          // 금액 패턴 포함 여부 확인
          if (/\d[\d,]*\s*만\s*원|\d[\d,]*\s*억/.test(m[0])) {
            costText = m[0].replace(/\s+/g, ' ').trim().slice(0, 100);
            break;
          }
        }
      }
    }

    return { available: true, ...(costText ? { cost: costText } : {}) };
  }

  // ── A11. 층별 분양가 추출 ─────────────────────────────────────────────────
  extractFloorPrices(text: string): Array<{ floor: string; price: number }> | null {
    const results: Array<{ floor: string; price: number }> = [];

    // 섹션 탐색 키워드
    const sectionKeywords = ['층별 분양가', '층별분양가', '층별 공급금액', '층별공급금액', '층별 가격'];
    let section = '';
    for (const kw of sectionKeywords) {
      const idx = text.indexOf(kw);
      if (idx >= 0) {
        section = text.slice(idx, idx + 3000);
        break;
      }
    }
    if (!section) {
      // fallback: 공급금액 섹션 내에서 층별 패턴 탐색
      const payIdx = text.search(/공급금액|분양가격표/);
      if (payIdx >= 0) {
        section = text.slice(payIdx, payIdx + 5000);
      }
    }
    if (!section) return null;

    const toPrice = (raw: string): number => {
      const cleaned = raw.replace(/,/g, '');
      const n = parseInt(cleaned, 10);
      // 천원 단위 → 원 변환 (3~6자리 숫자인 경우)
      if (n > 0 && n < 1_000_000) return n * 1000;
      return n;
    };

    // 패턴 1: "N층 NNN,NNN,NNN" 또는 "N~M층 NNN,NNN,NNN"
    const floorPricePattern = /(\d+\s*(?:~|∼|~|[-]\s*)?\s*\d*\s*층)\s*[:：]?\s*(\d{1,4},\d{3}(?:,\d{3})?)/g;
    for (const m of section.matchAll(floorPricePattern)) {
      const floor = m[1].replace(/\s+/g, '').trim();
      const price = toPrice(m[2]);
      if (price >= 10_000_000 && price <= 20_000_000_000) {
        results.push({ floor, price });
      }
    }

    // 패턴 2: "최고층 NNN,NNN,NNN" / "최저층 NNN,NNN,NNN"
    if (!results.length) {
      const extremePattern = /(?:최고층|최저층|최상층|저층|중층|고층)\s*[:：]?\s*(\d{1,4},\d{3}(?:,\d{3})?)/g;
      for (const m of section.matchAll(extremePattern)) {
        const floor = m[0].match(/(?:최고층|최저층|최상층|저층|중층|고층)/)?.[0] ?? '층';
        const price = toPrice(m[1]);
        if (price >= 10_000_000 && price <= 20_000_000_000) {
          results.push({ floor, price });
        }
      }
    }

    // 패턴 3: 컴팩트 테이블 — 층별 가격이 공백 없이 연결된 형식
    // 예: "1층580,000,0002~5층620,000,000"
    if (!results.length) {
      const compactPattern = /(\d+층|\d+~\d+층)\s*(\d{3},\d{3},\d{3})/g;
      for (const m of section.matchAll(compactPattern)) {
        const price = parseInt(m[2].replace(/,/g, ''), 10);
        if (price >= 10_000_000 && price <= 20_000_000_000) {
          results.push({ floor: m[1], price });
        }
      }
    }

    // 중복 제거 (동일 층 + 동일 가격)
    const seen = new Set<string>();
    const unique = results.filter((r) => {
      const key = `${r.floor}:${r.price}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return unique.length > 0 ? unique : null;
  }

  // ── A13. 분양가 상한제 적용 여부 추출 ────────────────────────────────────
  private extractPriceCapApplied(text: string): boolean | null {
    // 패턴 1: 명시적 "미적용" / "적용되지 않음"
    if (/분양가\s*상한제\s*(?:미적용|해당\s*없음|적용되지\s*않|비적용)/.test(text)) return false;

    // 패턴 2: 명시적 "적용"
    if (/분양가\s*상한제\s*적용/.test(text)) return true;

    // 패턴 3: "주택법 제57조" 언급 → 분양가상한제 근거 조항
    if (/주택법\s*제\s*57\s*조/.test(text)) return true;

    // 패턴 4: "분양가 상한" 언급
    if (/분양가\s*상한/.test(text)) return true;

    // 패턴 5: "추정분양가" → 보통 분양가상한제 적용 공고
    if (/추정\s*분양가/.test(text)) return true;

    return null;
  }

  private toNumber(value: any): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return isNaN(n) ? null : n;
  }
}
