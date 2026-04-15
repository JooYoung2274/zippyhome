import { Injectable } from '@nestjs/common';

export interface ChecklistItem {
  category: string;
  item: string;
  required: boolean;
}

interface GenerateParams {
  supplyType: 'public' | 'private';
  specialSupplyType?: string;
  priceCapApplied: boolean | null;
}

@Injectable()
export class ChecklistService {
  generate(params: GenerateParams): ChecklistItem[] {
    const { supplyType, specialSupplyType, priceCapApplied } = params;
    const items: ChecklistItem[] = [];

    // 공통 서류
    const common: Array<[string, string, boolean]> = [
      ['공통', '주민등록등본', true],
      ['공통', '인감증명서', true],
      ['공통', '청약통장 가입확인서', true],
      ['공통', '소득증빙서류', true],
    ];
    for (const [category, item, required] of common) {
      items.push({ category, item, required });
    }

    // 공공분양 추가 서류
    if (supplyType === 'public') {
      items.push({ category: '공공분양', item: '건강보험료 납부확인서', required: true });
      items.push({ category: '공공분양', item: '금융정보 제공 동의서', required: true });
    }

    // 특별공급 서류
    if (specialSupplyType) {
      switch (specialSupplyType) {
        case 'newlywed':
          items.push({ category: '특별공급(신혼부부)', item: '혼인관계증명서', required: true });
          items.push({ category: '특별공급(신혼부부)', item: '가족관계증명서', required: true });
          break;
        case 'multiChild':
          items.push({ category: '특별공급(다자녀)', item: '가족관계증명서', required: true });
          items.push({ category: '특별공급(다자녀)', item: '자녀 주민등록등본', required: true });
          break;
        case 'firstTime':
          items.push({ category: '특별공급(생애최초)', item: '주택 소유 이력 확인서', required: true });
          items.push({ category: '특별공급(생애최초)', item: '소득세 납세증명서', required: true });
          break;
        case 'elderly':
          items.push({ category: '특별공급(노부모)', item: '가족관계증명서', required: true });
          items.push({ category: '특별공급(노부모)', item: '부모 주민등록등본', required: true });
          break;
        case 'disabled':
          items.push({ category: '특별공급(장애인)', item: '장애인 등록증', required: true });
          break;
        default:
          items.push({ category: '특별공급', item: '자격 증빙 서류', required: true });
      }
    }

    // 분양가 상한제 적용 시 추가 서류
    if (priceCapApplied === true) {
      items.push({ category: '분양가상한제', item: '자금조달계획서', required: true });
      items.push({ category: '분양가상한제', item: '주택청약 자격 확인서', required: false });
    }

    return items;
  }
}
