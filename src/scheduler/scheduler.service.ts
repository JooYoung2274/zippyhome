import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { Announcement } from '../announcements/entities/announcement.entity';
import { AnnouncementsService } from '../announcements/announcements.service';

export interface CollectionRecord {
  runAt: Date;
  status: 'success' | 'failed';
  collected: number;
  error?: string;
}

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);
  private readonly history: CollectionRecord[] = [];
  private isRunning = false;

  constructor(
    @InjectRepository(Announcement)
    private readonly announcementRepo: Repository<Announcement>,
    private readonly announcementsService: AnnouncementsService,
  ) {}

  // 매일 오전 8시 자동 수집 (크론)
  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async scheduledCollection(): Promise<void> {
    this.logger.log('자동 수집 시작 (스케줄)');
    await this.runCollection();
  }

  // 관리자가 수동으로 트리거
  async manualCollection(): Promise<CollectionRecord> {
    this.logger.log('수동 수집 시작 (관리자 요청)');
    return this.runCollection();
  }

  getStatus(): {
    isRunning: boolean;
    lastRun: CollectionRecord | null;
    history: CollectionRecord[];
  } {
    return {
      isRunning: this.isRunning,
      lastRun: this.history[this.history.length - 1] ?? null,
      history: this.history.slice(-10), // 최근 10건
    };
  }

  // 실패한 공고 재분석
  async retryFailed(announcementId: string): Promise<void> {
    const announcement = await this.announcementRepo.findOne({
      where: { id: announcementId, status: 'failed' },
    });
    if (!announcement) return;

    this.logger.log(`재시도: ${announcementId}`);
    await this.announcementsService.processAsync(announcementId);
  }

  private async runCollection(): Promise<CollectionRecord> {
    if (this.isRunning) {
      this.logger.warn('이미 수집 중입니다.');
      return { runAt: new Date(), status: 'failed', collected: 0, error: '이미 수집 중' };
    }

    this.isRunning = true;
    const record: CollectionRecord = { runAt: new Date(), status: 'success', collected: 0 };

    try {
      // downloads_raw_data/ 폴더 스캔 → 신규 PDF 인제스트
      const downloadDir = path.resolve(
        process.cwd(),
        process.env.LH_DOWNLOAD_DIR ?? '../data-parsing/downloads_raw_data',
      );

      if (!fs.existsSync(downloadDir)) {
        this.logger.warn(`다운로드 폴더 없음: ${downloadDir}`);
        record.collected = 0;
      } else {
        const pdfFiles = fs.readdirSync(downloadDir)
          .filter((f) => f.endsWith('.pdf'))
          .map((f) => path.join(downloadDir, f));

        this.logger.log(`PDF ${pdfFiles.length}건 발견 — 신규 인제스트 시작`);

        const BATCH_SIZE = parseInt(process.env.INGEST_BATCH_SIZE ?? '5', 10);
        const BATCH_DELAY_MS = parseInt(process.env.INGEST_BATCH_DELAY_MS ?? '180000', 10); // 기본 3분

        let ingested = 0;
        for (let i = 0; i < pdfFiles.length; i += BATCH_SIZE) {
          const batch = pdfFiles.slice(i, i + BATCH_SIZE);
          let batchNew = 0;
          for (const filePath of batch) {
            const { skipped } = await this.announcementsService.ingestLocalFile(filePath);
            if (!skipped) { ingested++; batchNew++; }
          }

          const isLastBatch = i + BATCH_SIZE >= pdfFiles.length;
          const batchNum = Math.floor(i / BATCH_SIZE) + 1;

          if (!isLastBatch && batchNew > 0) {
            // 신규 분석이 있었을 때만 대기 (발열 방지)
            this.logger.log(`배치 ${batchNum} 완료 (신규 ${batchNew}건) — ${BATCH_DELAY_MS / 1000}초 대기 중...`);
            await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
          } else if (!isLastBatch) {
            this.logger.log(`배치 ${batchNum} 전체 스킵 — 대기 없이 계속`);
          }
        }

        record.collected = ingested;
        this.logger.log(`인제스트 완료: 신규 ${ingested}건 / 전체 ${pdfFiles.length}건`);
      }
    } catch (err) {
      record.status = 'failed';
      record.error = err.message;
      this.logger.error(`수집 실패: ${err.message}`);
    } finally {
      this.isRunning = false;
      this.history.push(record);
    }

    return record;
  }
}
