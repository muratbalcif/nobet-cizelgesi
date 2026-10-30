import { checksumGenericRuleProfileV3, GenericRuleProfileV3, validateGenericRuleProfileV3 } from './generic-rule-profile-v3';

export interface IndustryRuleTemplate {
  readonly industryCode: string;
  readonly code: string;
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly snapshot: GenericRuleProfileV3;
  readonly checksum: string;
}
const definitions: ReadonlyArray<Omit<IndustryRuleTemplate,'snapshot'|'checksum'> & { snapshot:unknown }> = [
  { industryCode:'HEALTHCARE', code:'BALANCED', version:1, label:'Dengeli sağlık nöbeti',
    description:'Sağlık birimleri için örnek başlangıç ayarları; kurumsal/mevzuat onayı gerektirir.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:40,weekend:40,holiday:15,preference:5},requiredQualifications:[]} },
  { industryCode:'SECURITY', code:'BALANCED', version:1, label:'Güvenlik vardiya dengesi',
    description:'Güvenlik ekipleri için örnek öneri; sertifika, lokasyon ve mevzuat kontrolü ayrıca gerekir.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:35,weekend:35,holiday:20,preference:10},requiredQualifications:[]} },
  { industryCode:'MANUFACTURING', code:'BALANCED', version:1, label:'Üretim vardiya dengesi',
    description:'Üretim ekipleri için örnek öneri; işyeri riskleri ve çalışma mevzuatı ayrıca doğrulanmalıdır.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:35,weekend:30,holiday:15,preference:20},requiredQualifications:[]} },
  { industryCode:'PUBLIC_SERVICES', code:'BALANCED', version:1, label:'Kamu görev dengesi',
    description:'Kamu birimleri için örnek; kurumun çalışma usulü onayı gereklidir.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:25,weekend:35,holiday:25,preference:15},requiredQualifications:[]} },
  { industryCode:'RETAIL_SERVICES', code:'BALANCED', version:1, label:'Hizmet vardiya dengesi',
    description:'Hizmet birimleri için örnek başlangıç değerleri.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:20,weekend:35,holiday:15,preference:30},requiredQualifications:[]} },
  { industryCode:'CUSTOM', code:'BALANCED', version:1, label:'Genel vardiya dengesi',
    description:'Herhangi bir mevzuat onayı içermeyen genel başlangıç profili.',
    snapshot:{schemaVersion:3,minimumRestMinutes:660,maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
      fairnessWeights:{night:25,weekend:25,holiday:25,preference:25},requiredQualifications:[]} },
];

export const RULE_TEMPLATES_V1: readonly IndustryRuleTemplate[] = Object.freeze(definitions.map(item => {
  const snapshot=validateGenericRuleProfileV3(item.snapshot);
  return Object.freeze({industryCode:item.industryCode,code:item.code,version:item.version,label:item.label,
    description:item.description,snapshot,checksum:checksumGenericRuleProfileV3(snapshot)});
}));

export function availableRuleTemplates(industryCode:string) {
  return RULE_TEMPLATES_V1.filter(item=>item.industryCode===industryCode);
}
export function resolveRuleTemplate(industryCode:string,code:string,version:number):IndustryRuleTemplate|undefined {
  return RULE_TEMPLATES_V1.find(item=>item.industryCode===industryCode && item.code===code && item.version===version);
}
