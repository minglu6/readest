import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { UserPlan } from '@/types/quota';

interface AccountActionsProps {
  userPlan: UserPlan;
  iapAvailable: boolean;
  onLogout: () => void;
  onRestorePurchase?: () => void;
  onManageSubscription?: () => void;
  onManageStorage?: () => void;
  onManageSharedLinks?: () => void;
  onManageSync?: () => void;
}

const AccountActions: React.FC<AccountActionsProps> = ({
  userPlan,
  iapAvailable,
  onLogout,
  onRestorePurchase,
  onManageSubscription,
  onManageStorage,
  onManageSharedLinks,
  onManageSync,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();

  return (
    <div className='flex flex-col gap-4 md:grid md:grid-cols-2 lg:grid-cols-3'>
      {appService?.hasIAP && iapAvailable ? (
        <button
          onClick={onRestorePurchase}
          className='w-full rounded-lg bg-blue-100 px-6 py-3 font-medium text-blue-600 transition-colors hover:bg-blue-200 md:w-auto'
        >
          {_('Restore Purchase')}
        </button>
      ) : (
        userPlan !== 'free' && (
          <button
            onClick={onManageSubscription}
            className='w-full rounded-lg bg-blue-100 px-6 py-3 font-medium text-blue-600 transition-colors hover:bg-blue-200 md:w-auto'
          >
            {_('Manage Subscription')}
          </button>
        )
      )}
      {onManageSync && (
        <button
          onClick={onManageSync}
          className='w-full rounded-lg bg-blue-100 px-6 py-3 font-medium text-blue-600 transition-colors hover:bg-blue-200 md:w-auto'
        >
          {_('Manage Sync')}
        </button>
      )}
      {onManageStorage && (
        <button
          onClick={onManageStorage}
          className='w-full rounded-lg bg-purple-100 px-6 py-3 font-medium text-purple-600 transition-colors hover:bg-purple-200 md:w-auto'
        >
          {_('Manage Storage')}
        </button>
      )}
      {onManageSharedLinks && (
        <button
          onClick={onManageSharedLinks}
          className='w-full rounded-lg bg-purple-100 px-6 py-3 font-medium text-purple-600 transition-colors hover:bg-purple-200 md:w-auto'
        >
          {_('Manage Shared Links')}
        </button>
      )}
      <button
        onClick={onLogout}
        className='w-full rounded-lg bg-gray-200 px-6 py-3 font-medium text-gray-800 transition-colors hover:bg-gray-300 md:w-auto'
      >
        {_('Sign Out')}
      </button>
    </div>
  );
};

export default AccountActions;
