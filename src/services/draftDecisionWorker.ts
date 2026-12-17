import { buildDraftDecision } from './DraftDecisionEngine.ts';
import { planDraftScenarios } from './DraftScenarioPlanner.ts';
import type { DraftScenarioInput } from './DraftScenarioPlanner.ts';

type DraftDecisionWorkerRequest = { input: DraftScenarioInput };
type DraftDecisionWorkerResponse = {
  scenarios: Awaited<ReturnType<typeof planDraftScenarios>>;
  decision?: ReturnType<typeof buildDraftDecision>;
  error?: string;
};
type WorkerScope = {
  onmessage: ((event: MessageEvent<DraftDecisionWorkerRequest>) => void) | null;
  postMessage: (message: DraftDecisionWorkerResponse) => void;
};

const workerScope = self as unknown as WorkerScope;

workerScope.onmessage = ({ data }) => {
  try {
    const scenarios = planDraftScenarios(data.input);
    const decision = buildDraftDecision(data.input, scenarios);
    workerScope.postMessage({ scenarios, decision });
  } catch (error) {
    workerScope.postMessage({
      scenarios: [],
      error: error instanceof Error ? error.message : 'Draft recommendations could not be calculated.',
    });
  }
};