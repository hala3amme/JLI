import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@jli/shared';
import { createContext, ReactNode, useContext } from 'react';
import { ApiError, get } from './api';

interface AuthState {
  me: MeResponse | null;
  loading: boolean;
  refresh: () => Promise<void>;
}
const Ctx = createContext<AuthState>({ me: null, loading: true, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    retry: false,
    queryFn: async () => {
      try {
        return await get<MeResponse>('/api/auth/me');
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null;
        throw e;
      }
    },
  });
  return (
    <Ctx.Provider
      value={{
        me: q.data ?? null,
        loading: q.isLoading,
        refresh: async () => {
          await qc.invalidateQueries();
        },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
export const useAuth = () => useContext(Ctx);
