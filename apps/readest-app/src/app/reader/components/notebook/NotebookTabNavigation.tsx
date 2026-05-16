import clsx from 'clsx';
import React from 'react';
import { PiNotePencil } from 'react-icons/pi';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { NotebookTab } from '@/store/notebookStore';

interface NotebookTabNavigationProps {
  activeTab: NotebookTab;
  onTabChange: (tab: NotebookTab) => void;
}

/**
 * Post-AI cleanup (PR3): the notebook used to expose Notes + AI tabs.
 * AI features were removed for the internal/SSO build, so the bar now
 * shows just the Notes tab as a visual anchor. Kept as a component so the
 * notebook header layout (which expects this strip) stays intact.
 */
const NotebookTabNavigation: React.FC<NotebookTabNavigationProps> = ({
  activeTab,
  onTabChange,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();

  const tabs: NotebookTab[] = ['notes'];

  return (
    <div
      className={clsx(
        'bottom-tab border-base-300/50 bg-base-200/20 flex min-h-[52px] w-full border-t',
        appService?.hasRoundedWindow && 'rounded-window-bottom-right',
      )}
      dir='ltr'
    >
      {tabs.map((tab) => (
        <div
          key={tab}
          tabIndex={0}
          role='button'
          className={clsx(
            'm-1.5 flex-1 cursor-pointer rounded-lg p-2 transition-colors duration-200',
            activeTab === tab && 'bg-base-300/85',
          )}
          onClick={() => onTabChange(tab)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onTabChange(tab);
            }
          }}
          title={_('Notes')}
          aria-label={_('Notes')}
        >
          <div className='m-0 flex h-6 items-center p-0'>
            <PiNotePencil className='mx-auto' size={20} />
          </div>
        </div>
      ))}
    </div>
  );
};

export default NotebookTabNavigation;
