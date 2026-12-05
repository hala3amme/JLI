import { useQuery } from '@tanstack/react-query';
import type { COMMITTEES, COMMITTEE_ROLES, PERMISSION_KEYS } from '@jli/shared';
import { get } from './api';

interface Reference {
  committees: typeof COMMITTEES;
  roles: typeof COMMITTEE_ROLES;
  permissionKeys: typeof PERMISSION_KEYS;
}
export function useReference() {
  const q = useQuery({ queryKey: ['reference'], queryFn: () => get<Reference>('/api/reference'), staleTime: Infinity });
  const ref = q.data;
  return {
    ref,
    committeeName: (code: string) => ref?.committees.find((c) => c.code === code)?.nameAr ?? code,
    roleName: (code: string) => ref?.roles.find((r) => r.code === code)?.nameAr ?? code,
    keyName: (k: number) => ref?.permissionKeys.find((p) => p.key === k)?.nameAr ?? String(k),
  };
}
