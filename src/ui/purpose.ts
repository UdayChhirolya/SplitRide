import type { RidePurpose } from '@/lib/api';

export const PURPOSES: { value: RidePurpose; label: string; icon: 'briefcase' | 'person' | 'bag-handle' | 'ellipsis-horizontal' }[] = [
  { value: 'office', label: 'Office', icon: 'briefcase' },
  { value: 'personal', label: 'Personal', icon: 'person' },
  { value: 'errand', label: 'Shopping', icon: 'bag-handle' },
  { value: 'other', label: 'Other', icon: 'ellipsis-horizontal' },
];
export const purposeOf = (p?: RidePurpose | null) => PURPOSES.find((x) => x.value === p) ?? null;
