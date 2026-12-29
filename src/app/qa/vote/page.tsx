import { VoteTrial } from '@/qa/VoteTrial';

// Protected by the /qa layout and proxy. The wallet and the chain are real; there is no database.
export default function QaVotePage() {
  return <VoteTrial />;
}
