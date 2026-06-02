import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Reading Leaderboard',
  description: 'See the weekly and all-time reading-time leaderboard and your own rank.',
};

export default function LeaderboardLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
