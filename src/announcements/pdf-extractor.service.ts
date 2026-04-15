// Design Ref: §5.3 — PdfExtractorService, pdf-parse 래퍼
import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as pdfParse from 'pdf-parse';

@Injectable()
export class PdfExtractorService {
  private readonly logger = new Logger(PdfExtractorService.name);

  async extract(filePath: string): Promise<string> {
    const buffer = fs.readFileSync(filePath);
    const data = await pdfParse(buffer);
    // PostgreSQL TEXT는 null byte(0x00)를 허용하지 않으므로 제거
    const raw = (data.text ?? '').replace(/\0/g, '').trim();

    if (!raw) {
      throw new Error('PDF 텍스트 추출 실패: 텍스트가 비어있습니다.');
    }

    // 한국어 PDF 레이어 중복 문제 처리
    const deduped = raw
      .split('\n')
      // 1. 연속 중복 줄 제거
      .filter((line, i, arr) => i === 0 || line.trim() !== arr[i - 1].trim())
      // 2. 단편 토큰 제거: 5자 미만 단독 줄 (숫자·날짜·특수기호·알파숫자 조합 제외)
      .filter((line) => {
        const t = line.trim();
        if (t.length === 0) return true;          // 빈 줄 유지
        if (t.length >= 5) return true;           // 충분히 긴 줄 유지
        if (/^[\d\.\-\/\(\)㎡]+$/.test(t)) return true; // 숫자/날짜/면적 유지
        if (/^[A-Za-z0-9가-힣]{1,4}$/.test(t)) return true; // 알파숫자/한글 조합 토큰 유지 (59A, 84B, 합계 등)
        return false;
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    this.logger.log(`PDF 텍스트 추출 완료 (${deduped.length}자, 원본 ${raw.length}자): ${filePath}`);
    return deduped;
  }
}
