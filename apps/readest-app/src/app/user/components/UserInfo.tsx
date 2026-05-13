import { PiUserCircle } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { PlanDetails } from '../utils/plan';

interface UserInfoProps {
  /**
   * Primary display name. After the migration to iSungrow SSO Identity
   * this is the user's login name (`userCode`); there is no avatar URL or
   * "full name" field in the SSO payload.
   */
  userFullName: string;
  /**
   * Secondary line. After the migration this carries the employee number
   * (`userNo`), which is required for the watermark / audit features and
   * is the most useful identifier to surface on the profile page.
   */
  userEmail: string;
  planDetails: PlanDetails;
}

const UserInfo: React.FC<UserInfoProps> = ({ userFullName, userEmail, planDetails }) => {
  const _ = useTranslation();
  return (
    <div className='flex flex-col items-center gap-x-6 gap-y-2 md:flex-row md:items-center'>
      <div className='aspect-square h-16 w-16 flex-shrink-0 md:h-24 md:w-24'>
        <PiUserCircle className='h-full w-full' />
      </div>

      <div className='flex-grow text-center md:text-left'>
        <h2 className='text-base-content text-xl font-bold md:text-2xl'>{userFullName}</h2>
        <p className='text-base-content/60'>{userEmail}</p>
        <div className='mt-3'>
          <span
            className={`inline-block rounded-full px-3 py-1 text-sm font-medium ${planDetails.color}`}
          >
            {_(planDetails.name)}
          </span>
        </div>
      </div>
    </div>
  );
};

export default UserInfo;
