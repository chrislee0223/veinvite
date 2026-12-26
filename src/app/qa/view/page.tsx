import { SituationViewer } from '@/qa/practice/SituationViewer';

// Protected by the /qa layout and proxy. Every screen is drawn without a server, wallet or chain.
export default function QaViewPage() {
  return <SituationViewer />;
}
