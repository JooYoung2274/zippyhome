// Design Ref: §4.1 — POST /announcements/upload Response (202)
export class UploadResponseDto {
  id: string;
  status: 'processing' | 'done' | 'failed' | 'pending';
  message: string;
}
