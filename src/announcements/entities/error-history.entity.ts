import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('error_history')
export class ErrorHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'original_filename' })
  originalFilename: string;

  @Column({ name: 'file_path' })
  filePath: string;

  @Column({ name: 'error_type' })
  errorType: string; // 'unit_type_parse_failed' | 'pdf_extract_failed' | 'analysis_failed'

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
