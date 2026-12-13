import type { DocKind } from '@/lib/api';

export const DOC_KINDS: { kind: DocKind; label: string; icon: 'card' | 'id-card' | 'document-text' | 'shield-checkmark' | 'leaf' | 'folder'; private: boolean }[] = [
  { kind: 'plate', label: 'Number plate', icon: 'card', private: false },
  { kind: 'licence', label: 'Driving licence', icon: 'id-card', private: true },
  { kind: 'rc', label: 'RC', icon: 'document-text', private: false },
  { kind: 'insurance', label: 'Insurance', icon: 'shield-checkmark', private: false },
  { kind: 'puc', label: 'PUC', icon: 'leaf', private: false },
  { kind: 'other', label: 'Other', icon: 'folder', private: false },
];
export const docKind = (k: DocKind) => DOC_KINDS.find((d) => d.kind === k) ?? DOC_KINDS[DOC_KINDS.length - 1];

/** Days until a YYYY-MM-DD date (local), rounded up. */
export const daysUntil = (date: string, now = Date.now()) => {
  const [y, m, d] = date.split('-').map(Number);
  const end = new Date(y, m - 1, d).getTime();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return Math.round((end - today.getTime()) / 86_400_000);
};

export const expiryText = (days: number) =>
  days < 0 ? `expired ${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'expires today' : days <= 60 ? `expires in ${days} day${days === 1 ? '' : 's'}` : 'valid';
