import { useEffect, useRef, useState } from 'react';
import { usePlannerRefresh } from './usePlannerRefresh.js';
import type { FarmProfile } from '@munda/contracts';
import type { InstrumentObservation } from '../features/plans/instrument-plan.js';
import type { FarmSuggestion } from '../features/plans/ai-suggestions.js';
import { Review } from '../features/reviews/Review.js';
import { AttentionView } from '../features/reviews/AttentionView.js';
import { NewTask } from '../features/tasks/NewTask.js';
import { createTaskDraft } from '../features/tasks/task-draft.js';
import { TaskDetail } from '../features/tasks/TaskDetail.js';
import { TasksView } from '../features/tasks/TasksView.js';
import { Onboard } from '../features/onboarding/Onboarding.js';
import { useReadinessBanner } from '../features/onboarding/useReadinessBanner.js';
import { initialSetup } from './mock-api.js';
import { FarmHistoryView } from '../features/history/FarmHistoryView.js';
import { HomeView } from '../features/dashboard/HomeView.js';
import { ObservationDetail } from '../features/history/ObservationDetail.js';
import { InsightFlow } from '../features/insights/InsightFlow.js';
import { InsightsView } from '../features/insights/InsightsView.js';
import { VoiceNoticeFlow } from '../features/updates/VoiceNoticeFlow.js';
import { Header, Menu, PlannerStartup, Side, cap } from '../components/PlannerShared.js';
import type {
  FarmHistoryObservation,
  Insight,
  OperatorInsightUpdate,
  PlannerVoiceNotice,
  Setup,
  Step,
  TaskSeed,
  Tab,
  Task,
} from './types.js';
import { storageKeys } from './storage-keys.js';
import { mergeActivatedTasks } from './task-state.js';
import {
  approvePlannerTask,
  createPlannerTask,
  createPlannerNotice,
  completePlannerReview,
  confirmPlannerTaskTranscription,
  createManualPlannerTaskTranscription,
  getPlannerSetup,
  getPlannerState,
  ensurePlannerSuggestions,
  listPlannerFarms,
  PlannerApiError,
  requestPlannerEvidence,
  savePlannerSetup,
  sharePlannerInsight,
  transcribePlannerTaskReport,
  validatePlannerInsight,
} from './api.js';
import '../planner-v2.css';

const seedObservations: InstrumentObservation[] = [];
export function PlannerWorkspace() {
  const [farmId, setFarmId] = useState(() => localStorage.getItem(storageKeys.farmId));
  const [setup, setSetup] = useState<Setup>(() => {
    const saved = JSON.parse(localStorage.getItem(storageKeys.setup) || 'null') || {};
    return {
      ...initialSetup,
      ...saved,
      crops: (saved.crops || []).map((crop: string | Setup['crops'][number]) =>
        typeof crop === 'string' ? { name: crop, variety: '', place: '' } : crop,
      ),
    };
  });
  const [ready, setReady] = useState(false);
  const [setupIdentity, setSetupIdentity] = useState<{
    farmId: string;
    version: number;
  } | null>(null);
  const [knownFarms, setKnownFarms] = useState<FarmProfile[] | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [bootstrapError, setBootstrapError] = useState('');
  const [setupSaveError, setSetupSaveError] = useState('');
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [step, setStep] = useState<Step>('people');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [voiceNotices, setVoiceNotices] = useState<PlannerVoiceNotice[]>([]);
  const [observations] = useState<InstrumentObservation[]>(seedObservations);
  const [farmHistory, setFarmHistory] = useState<FarmHistoryObservation[]>([]);
  const [suggestions, setSuggestions] = useState<FarmSuggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState('');
  const [tab, setTab] = useState<Tab>('home');
  const [menu, setMenu] = useState(false);
  const restoringHistory = useRef(false);
  const lastHistory = useRef<{ signature: string; depth: number } | null>(null);
  const [review, setReview] = useState<Task | null>(null);
  const [activeInsightId, setActiveInsightId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [taskSeed, setTaskSeed] = useState<TaskSeed>();
  const [taskDraft, setTaskDraft] = useState(() => createTaskDraft(setup));
  const [creatingNotice, setCreatingNotice] = useState(false);
  const [activeObservationId, setActiveObservationId] = useState<string | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [taskSaveError, setTaskSaveError] = useState('');
  const [reviewSaveError, setReviewSaveError] = useState('');
  const readinessBanner = useReadinessBanner(farmId, setup);
  const plannerRefresh = usePlannerRefresh(
    setupIdentity?.farmId || farmId,
    ready &&
      !bootstrapping &&
      !bootstrapError &&
      !busy &&
      !review &&
      !creating &&
      !creatingNotice &&
      !activeInsightId &&
      !activeObservationId &&
      !activeTaskId,
    (state) => {
      setTasks(state.tasks);
      setVoiceNotices(state.notices);
      setInsights(state.insights);
      setFarmHistory(state.farmHistory);
      setSuggestions(state.suggestions);
    },
    tab === 'home',
  );
  useEffect(() => {
    const bootstrap = async () => {
      setBootstrapping(true);
      setBootstrapError('');
      let selectedFarmId = farmId;
      let record;

      if (selectedFarmId) {
        try {
          record = await getPlannerSetup(selectedFarmId);
        } catch (error) {
          if (!(error instanceof PlannerApiError) || error.status !== 404) throw error;
          localStorage.removeItem(storageKeys.farmId);
          localStorage.removeItem(storageKeys.setup);
          setSetupIdentity(null);
          selectedFarmId = null;
        }
      }

      if (!selectedFarmId) {
        const farms = await listPlannerFarms();
        const persistedSetups = (
          await Promise.all(
            farms.map(async (farm) => {
              try {
                return { farm, record: await getPlannerSetup(farm.id) };
              } catch (error) {
                if (error instanceof PlannerApiError && error.status === 404) return null;
                throw error;
              }
            }),
          )
        ).filter((item): item is NonNullable<typeof item> => item !== null);

        if (persistedSetups.length > 1) {
          setKnownFarms(persistedSetups.map(({ farm }) => farm));
          return;
        }
        if (persistedSetups.length === 0) {
          setFarmId(null);
          setKnownFarms(null);
          setReady(false);
          setSuggestions([]);
          setSuggestionsLoading(false);
          return;
        }
        selectedFarmId = persistedSetups[0].farm.id;
        record = persistedSetups[0].record;
        setFarmId(selectedFarmId);
        localStorage.setItem(storageKeys.farmId, selectedFarmId);
      }

      record ??= await getPlannerSetup(selectedFarmId);
      const {
        farmId: loadedFarmId,
        version,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        ...savedSetup
      } = record;
      setSetup(savedSetup);
      setSetupIdentity({ farmId: loadedFarmId, version });
      localStorage.setItem(storageKeys.setup, JSON.stringify(savedSetup));
      setKnownFarms(null);
      setReady(true);

      const plannerState = await getPlannerState(selectedFarmId);
      setTasks(plannerState.tasks);
      setVoiceNotices(plannerState.notices);
      setInsights(plannerState.insights);
      setFarmHistory(plannerState.farmHistory);
      setSuggestionsLoading(true);
      setSuggestionsError('');
      try {
        setSuggestions(await ensurePlannerSuggestions(selectedFarmId));
      } catch (error) {
        setSuggestionsError(
          error instanceof Error ? error.message : 'AI suggestions could not be prepared.',
        );
      } finally {
        setSuggestionsLoading(false);
      }
    };
    bootstrap()
      .catch((error: unknown) => {
        setBootstrapError(
          error instanceof Error ? error.message : 'The saved farm setup could not be loaded.',
        );
      })
      .finally(() => setBootstrapping(false));
  }, [bootstrapAttempt, farmId]);
  useEffect(() => {
    const restore = (event: PopStateEvent) => {
      const state = event.state as {
        munda?: boolean;
        tab?: Tab;
        step?: Step;
        reviewId?: string | null;
        insightId?: string | null;
        creating?: boolean;
        creatingNotice?: boolean;
      } | null;
      if (!state?.munda) return;
      restoringHistory.current = true;
      setTab(state.tab ?? 'home');
      setStep(state.step ?? 'people');
      setReview(tasks.find((task) => task.id === state.reviewId) ?? null);
      setActiveInsightId(state.insightId ?? null);
      setCreating(Boolean(state.creating));
      setCreatingNotice(Boolean(state.creatingNotice));
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [tasks]);
  useEffect(() => {
    if (bootstrapping) return;
    const onboardingOrder: Step[] = ['people', 'farm', 'crops', 'season', 'places', 'finish'];
    const flowOpen = Boolean(review || activeInsightId || creating || creatingNotice);
    const depth = ready ? (flowOpen ? 1 : 0) : onboardingOrder.indexOf(step) + 1;
    const state = {
      munda: true,
      tab,
      step,
      reviewId: review?.id ?? null,
      insightId: activeInsightId,
      creating,
      creatingNotice,
    };
    const signature = JSON.stringify(state);
    const previous = lastHistory.current;
    if (restoringHistory.current) {
      restoringHistory.current = false;
      lastHistory.current = { signature, depth };
      return;
    }
    if (!previous) window.history.replaceState(state, '');
    else if (previous.signature !== signature) {
      if (depth < previous.depth) window.history.replaceState(state, '');
      else window.history.pushState(state, '');
    }
    lastHistory.current = { signature, depth };
  }, [activeInsightId, bootstrapping, creating, creatingNotice, ready, review, step, tab]);
  if (bootstrapping)
    return <PlannerStartup title="Loading farm setup…" copy="Connecting to the Munda server." />;
  if (bootstrapError)
    return (
      <PlannerStartup title="Farm setup could not be loaded" copy={bootstrapError}>
        <button className="primary" onClick={() => setBootstrapAttempt((attempt) => attempt + 1)}>
          Try again
        </button>
      </PlannerStartup>
    );
  if (knownFarms?.length)
    return (
      <PlannerStartup
        title="Choose a farm"
        copy="Munda found more than one persisted farm on this server."
      >
        <div className="stack">
          {knownFarms.map((farm) => (
            <button
              className="secondary"
              key={farm.id}
              onClick={() => {
                localStorage.setItem(storageKeys.farmId, farm.id);
                setKnownFarms(null);
                setFarmId(farm.id);
              }}
            >
              {farm.name} · {farm.locality}
            </button>
          ))}
          <button className="text" onClick={() => setKnownFarms(null)}>
            Set up a new farm
          </button>
        </div>
      </PlannerStartup>
    );
  if (!ready)
    return (
      <Onboard
        value={setup}
        change={setSetup}
        step={step}
        setStep={setStep}
        busy={busy}
        saveError={setupSaveError}
        finish={async () => {
          setBusy(true);
          setSetupSaveError('');
          try {
            const record = await savePlannerSetup(setup, setupIdentity || undefined);
            const {
              farmId: savedFarmId,
              version: savedVersion,
              createdAt: _createdAt,
              updatedAt: _updatedAt,
              ...savedSetup
            } = record;
            setSetup(savedSetup);
            setSetupIdentity({ farmId: savedFarmId, version: savedVersion });
            setFarmId(savedFarmId);
            localStorage.setItem(storageKeys.farmId, savedFarmId);
            localStorage.setItem(storageKeys.setup, JSON.stringify(savedSetup));
            setReady(true);
          } catch (error) {
            setSetupSaveError(
              error instanceof Error ? error.message : 'The farm setup could not be saved.',
            );
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  if (review)
    return (
      <Review
        task={review}
        operator={setup.operator}
        operatorLanguage={setup.operatorLanguage}
        busy={busy}
        error={reviewSaveError}
        back={() => setReview(null)}
        prepareTranscript={async () => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          if (!review.submissionId) throw new Error('The report could not be identified.');
          return transcribePlannerTaskReport(selectedFarmId, review.submissionId);
        }}
        confirmTranscript={async (submissionId, confirmedText) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          return confirmPlannerTaskTranscription(
            selectedFarmId,
            submissionId,
            confirmedText,
            setup.planner,
          );
        }}
        createManualTranscript={async (submissionId, transcriptText) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          return createManualPlannerTaskTranscription(
            selectedFarmId,
            submissionId,
            transcriptText,
            setup.planner,
          );
        }}
        requestEvidence={async (reason, guidanceAudio) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          const persisted = await requestPlannerEvidence(
            selectedFarmId,
            review,
            reason,
            guidanceAudio,
          );
          setTasks((current) =>
            persisted
              ? mergeActivatedTasks(current, [persisted])
              : current.filter((task) => task.id !== review.id),
          );
          setReview(null);
          setTab('home');
        }}
        complete={async (confirmedText) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) {
            setReviewSaveError('The current farm could not be identified.');
            return;
          }
          setBusy(true);
          setReviewSaveError('');
          try {
            if (!review.submissionId) throw new Error('The report could not be identified.');
            await completePlannerReview(
              selectedFarmId,
              review.submissionId,
              confirmedText,
              setup.planner,
            );
            const refreshed = await getPlannerState(selectedFarmId);
            setTasks(refreshed.tasks);
            setVoiceNotices(refreshed.notices);
            setInsights(refreshed.insights);
            setFarmHistory(refreshed.farmHistory);
            setSuggestions(refreshed.suggestions);
            setTab('home');
            setReview(null);
          } catch (error) {
            setReviewSaveError(
              error instanceof Error ? error.message : 'The review could not be saved.',
            );
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  const activeObservation = farmHistory.find((item) => item.id === activeObservationId);
  if (activeObservation)
    return (
      <ObservationDetail
        farmId={(setupIdentity?.farmId || farmId)!}
        observation={activeObservation}
        task={tasks.find((item) => item.id === activeObservation.taskId)}
        close={() => setActiveObservationId(null)}
        openTask={(taskId) => {
          setActiveObservationId(null);
          setActiveTaskId(taskId);
        }}
        followUp={() => {
          const seed: TaskSeed = {
            title: `Follow up: ${activeObservation.title}`,
            place: activeObservation.place,
            subject: tasks.find((item) => item.id === activeObservation.taskId)?.subject,
            provenance: [
              `submission:${activeObservation.submissionId}`,
              `review:${activeObservation.id}`,
            ],
          };
          setTaskSeed(seed);
          setActiveObservationId(null);
          setTaskDraft(createTaskDraft(setup, seed));
          setCreating(true);
        }}
      />
    );
  const activeTask = tasks.find((item) => item.id === activeTaskId);
  if (activeTask)
    return (
      <TaskDetail
        task={activeTask}
        observation={farmHistory.find((item) => item.taskId === activeTask.id)}
        close={() => setActiveTaskId(null)}
        openObservation={(observationId) => {
          setActiveTaskId(null);
          setActiveObservationId(observationId);
        }}
      />
    );
  const activeInsight = insights.find((insight) => insight.id === activeInsightId);
  if (activeInsight)
    return (
      <InsightFlow
        insight={activeInsight}
        operator={setup.operator}
        back={() => {
          setActiveInsightId(null);
          setTab('insights');
        }}
        createTask={() => {
          setActiveInsightId(null);
          setTab('tasks');
          setTaskDraft(createTaskDraft(setup));
          setCreating(true);
        }}
        validate={async () => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          const persisted = await validatePlannerInsight(selectedFarmId, activeInsight.id);
          setInsights((current) =>
            current.map((insight) => (insight.id === persisted.id ? persisted : insight)),
          );
        }}
        share={async (update: OperatorInsightUpdate) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('The current farm could not be identified.');
          const persisted = await sharePlannerInsight(selectedFarmId, activeInsight.id, update);
          setInsights((current) =>
            current.map((insight) => (insight.id === persisted.id ? persisted : insight)),
          );
        }}
      />
    );
  if (creatingNotice)
    return (
      <VoiceNoticeFlow
        operator={setup.operator}
        operatorLanguage={setup.operatorLanguage}
        cancel={() => {
          setCreatingNotice(false);
          setTab('insights');
        }}
        createTask={() => {
          setCreatingNotice(false);
          setTab('tasks');
          setTaskDraft(createTaskDraft(setup));
          setCreating(true);
        }}
        publish={async (notice) => {
          const selectedFarmId = setupIdentity?.farmId || farmId;
          if (!selectedFarmId) throw new Error('Save farm setup before sharing an update.');
          const persisted = await createPlannerNotice(selectedFarmId, notice);
          setVoiceNotices((current) => [persisted, ...current]);
          return persisted;
        }}
      />
    );
  const prepareSuggestedTask = (suggestion: TaskSeed) => {
    setTaskSeed(suggestion);
    setTaskDraft(createTaskDraft(setup, suggestion));
    setCreating(true);
  };
  return (
    <div className="shell">
      <Side
        setup={setup}
        tab={tab}
        select={(t) => {
          setTab(t);
          setMenu(false);
        }}
        menu={() => setMenu(true)}
      />
      <main>
        <header className="mobile-head">
          <b>MUNDA</b>
          <button onClick={() => setMenu(true)}>☰</button>
        </header>
        {menu ? (
          <Menu
            setup={setup}
            close={() => setMenu(false)}
            edit={(target) => {
              setReady(false);
              setStep(target);
            }}
          />
        ) : (
          <>
            <Header
              title={
                tab === 'home'
                  ? `Welcome, ${setup.planner || 'planner'}`
                  : tab === 'tasks'
                    ? 'Tasks'
                    : tab === 'insights'
                      ? 'Farm insights'
                      : tab === 'attention'
                        ? 'Needs your review'
                        : 'Farm history'
              }
              copy={
                tab === 'home'
                  ? `Here is what needs your attention at ${setup.farm || 'the farm'}.`
                  : tab === 'tasks'
                    ? 'Planned work and standalone requests.'
                    : tab === 'insights'
                      ? 'Reviewed conclusions from farm work.'
                      : tab === 'attention'
                        ? 'All reports and conclusions awaiting a planner decision.'
                        : 'Saved observations from completed and unplanned farm work.'
              }
              action={
                tab === 'home' || tab === 'tasks'
                  ? () => {
                      setTaskSeed(undefined);
                      setTaskDraft(createTaskDraft(setup));
                      setCreating(true);
                    }
                  : undefined
              }
              actionLabel="New task"
              secondaryAction={tab === 'insights' ? () => setCreatingNotice(true) : undefined}
              secondaryActionLabel="New update"
            />
            <nav className="tabs">
              {(['home', 'tasks', 'insights'] as Tab[]).map((t) => (
                <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                  {cap(t)}
                </button>
              ))}
            </nav>
            {tab === 'home' ? (
              <HomeView
                updateSuggestion={(updated) =>
                  setSuggestions((current) =>
                    current.map((item) => (item.id === updated.id ? updated : item)),
                  )
                }
                refreshState={plannerRefresh}
                farmId={(setupIdentity?.farmId || farmId)!}
                setup={setup}
                tasks={tasks}
                insights={insights}
                observations={observations}
                farmHistory={farmHistory}
                openObservation={setActiveObservationId}
                review={setReview}
                reviewInsight={setActiveInsightId}
                suggestions={suggestions}
                suggestionsLoading={suggestionsLoading}
                suggestionsError={suggestionsError}
                readinessDismissed={readinessBanner.dismissed}
                dismissReadiness={readinessBanner.dismiss}
                prepareSuggestedTask={prepareSuggestedTask}
                removeSuggestion={(suggestionId) =>
                  setSuggestions((current) => current.filter((item) => item.id !== suggestionId))
                }
                viewAttention={() => setTab('attention')}
                viewTasks={() => setTab('tasks')}
                viewHistory={() => setTab('history')}
              />
            ) : tab === 'tasks' ? (
              <TasksView
                updateSuggestion={(updated) =>
                  setSuggestions((current) =>
                    current.map((item) => (item.id === updated.id ? updated : item)),
                  )
                }
                tasks={tasks}
                observations={observations}
                farmId={(setupIdentity?.farmId || farmId)!}
                suggestions={suggestions}
                suggestionsLoading={suggestionsLoading}
                suggestionsError={suggestionsError}
                prepareSuggestedTask={prepareSuggestedTask}
                removeSuggestion={(suggestionId) =>
                  setSuggestions((current) => current.filter((item) => item.id !== suggestionId))
                }
                approveDraft={async (taskId) => {
                  const selectedFarmId = setupIdentity?.farmId || farmId;
                  if (!selectedFarmId) throw new Error('The current farm could not be identified.');
                  const approved = await approvePlannerTask(selectedFarmId, taskId);
                  setTasks((current) => mergeActivatedTasks(current, [approved]));
                }}
                openTask={setActiveTaskId}
              />
            ) : tab === 'insights' ? (
              <InsightsView insights={insights} notices={voiceNotices} open={setActiveInsightId} />
            ) : tab === 'attention' ? (
              <AttentionView
                farmId={setupIdentity?.farmId || farmId || ''}
                refresh={plannerRefresh.refresh}
                setup={setup}
                tasks={tasks}
                insights={insights}
                review={setReview}
                reviewInsight={setActiveInsightId}
              />
            ) : (
              <FarmHistoryView
                observations={farmHistory}
                openObservation={setActiveObservationId}
              />
            )}
          </>
        )}
      </main>
      {creating && (
        <NewTask
          setup={setup}
          addPlace={() => {
            setStep('places');
            setReady(false);
          }}
          draft={taskDraft}
          change={(patch) => setTaskDraft((current) => ({ ...current, ...patch }))}
          busy={busy}
          error={taskSaveError}
          initial={taskSeed}
          close={() => {
            setTaskDraft(createTaskDraft(setup));
            setCreating(false);
            setTaskSeed(undefined);
          }}
          save={async (v) => {
            const farmId = setupIdentity?.farmId || localStorage.getItem(storageKeys.farmId);
            if (!farmId) {
              setTaskSaveError('Save farm setup before creating a task.');
              return;
            }
            setBusy(true);
            setTaskSaveError('');
            try {
              const task = await createPlannerTask(farmId, v);
              setTasks((current) => mergeActivatedTasks(current, [task]));
              if (task.suggestionId)
                setSuggestions((current) =>
                  current.flatMap((item) => {
                    if (item.id !== task.suggestionId) return [item];
                    if (!item.tasks) return [];
                    const updated = {
                      ...item,
                      tasks: item.tasks.map((proposed) =>
                        proposed.id === task.suggestionTaskId
                          ? { ...proposed, taskId: task.id }
                          : proposed,
                      ),
                    };
                    return updated.tasks.some(
                      (proposed) => proposed.decision !== 'dismissed' && !proposed.taskId,
                    )
                      ? [updated]
                      : [];
                  }),
                );
              setTaskDraft(createTaskDraft(setup));
              setCreating(false);
              setTaskSeed(undefined);
              setTab('tasks');
            } catch (error) {
              setTaskSaveError(
                error instanceof Error ? error.message : 'The task could not be created.',
              );
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}
