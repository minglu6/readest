import { useRouter } from 'next/navigation';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { saveSysSettings } from '@/helpers/settings';
import { navigateToLibrary } from '@/utils/nav';

export const useUserActions = () => {
  const router = useRouter();
  const { envConfig } = useEnv();
  const { logout } = useAuth();

  const handleLogout = () => {
    logout();
    saveSysSettings(envConfig, 'keepLogin', false);
    navigateToLibrary(router);
  };

  return {
    handleLogout,
  };
};
