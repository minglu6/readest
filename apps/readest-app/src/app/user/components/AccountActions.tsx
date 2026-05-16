import { useTranslation } from '@/hooks/useTranslation';

interface AccountActionsProps {
  onLogout: () => void;
  onManageStorage?: () => void;
  onManageSync?: () => void;
}

const AccountActions: React.FC<AccountActionsProps> = ({
  onLogout,
  onManageStorage,
  onManageSync,
}) => {
  const _ = useTranslation();

  return (
    <div className='flex flex-col gap-4 md:grid md:grid-cols-2 lg:grid-cols-3'>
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
