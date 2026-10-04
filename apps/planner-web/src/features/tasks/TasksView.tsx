import type { InstrumentObservation } from '../plans/instrument-plan.js';
import {
  instrumentFarmPlan,
  instrumentFarmPlanFor,
  planProgress,
} from '../plans/instrument-plan.js';
import { SuggestionCard } from '../plans/SuggestionCard.js';
import type { FarmSuggestion } from '../plans/ai-suggestions.js';
import { Heading, Plan, Tag, TaskRow } from '../../components/PlannerShared.js';
import { storageKeys } from '../../app/storage-keys.js';
import type { Setup, Task, TaskSeed } from '../../app/types.js';

export function TasksView({
  tasks,
  observations,
  farmId,
  suggestions,
  suggestionsLoading,
  suggestionsError,
  prepareSuggestedTask,
  removeSuggestion,
  updateSuggestion,
  approveDraft,
  openTask,
}: {
  tasks: Task[];
  observations: InstrumentObservation[];
  farmId: string;
  suggestions: FarmSuggestion[];
  suggestionsLoading: boolean;
  suggestionsError: string;
  prepareSuggestedTask: (task: TaskSeed) => void;
  removeSuggestion: (suggestionId: string) => void;
  updateSuggestion: (suggestion: FarmSuggestion) => void;
  approveDraft: (taskId: string) => Promise<void>;
  openTask: (taskId: string) => void;
}) {
  const acceptedPlanNames = [
      ...new Set(
        tasks
          .filter((task) => task.status !== 'draft')
          .map((task) => task.plan)
          .filter((name): name is string => Boolean(name)),
      ),
    ],
    completedPlanNames = acceptedPlanNames.filter((name) => {
      const planTasks = tasks.filter((task) => task.plan === name && task.status !== 'draft');
      return planTasks.length > 0 && planTasks.every((task) => task.status === 'completed');
    }),
    activePlanNames = acceptedPlanNames.filter((name) => !completedPlanNames.includes(name)),
    plans = activePlanNames.filter((name) => name !== instrumentFarmPlan.title),
    planDrafts = tasks.filter((task) => task.status === 'draft' && task.plan),
    standalone = tasks.filter((task) => !task.plan && task.status !== 'completed'),
    completedStandalone = tasks.filter((task) => !task.plan && task.status === 'completed'),
    foundationTasks = tasks.filter((task) => task.plan === instrumentFarmPlan.title),
    foundationAccepted = foundationTasks.some((task) => task.status !== 'draft'),
    foundationCompleted = completedPlanNames.includes(instrumentFarmPlan.title),
    foundationLive = foundationAccepted && !foundationCompleted,
    storedSetup = JSON.parse(localStorage.getItem(storageKeys.setup) || 'null') as Setup | null,
    foundationPlan = instrumentFarmPlanFor(storedSetup || undefined);

  return (
    <div className="stack tasks-view">
      {tasks.length === 0 && (
        <article className="insight">
          <div className="row">
            <span className="alert">No tasks yet</span>
            <Tag>Waiting for a plan</Tag>
          </div>
          <h2>Tasks will appear here when work is ready to prepare</h2>
          <p>
            Review suggested work or create a standalone task. An accepted task opens its
            preparation flow; it remains a draft until its voice instructions and observation prompt
            are recorded, then requires explicit approval before it is sent to the field.
          </p>
        </article>
      )}
      {foundationLive && (
        <section>
          <Heading
            eye="Active plan"
            title={foundationPlan.title}
            count={`${foundationTasks.length} ${foundationTasks.length === 1 ? 'task' : 'tasks'}`}
          />
          <Plan
            title={foundationPlan.title}
            goal={foundationPlan.goal}
            progress={planProgress(observations, foundationPlan.items)}
            next="Complete the active field tasks"
          />
          {foundationTasks.map((task) => (
            <TaskRow
              farmId={farmId}
              key={task.id}
              task={task}
              approve={task.status === 'draft' ? () => approveDraft(task.id) : undefined}
            />
          ))}
        </section>
      )}
      {(suggestions.length > 0 || suggestionsLoading || suggestionsError) && (
        <section>
          <Heading eye="Munda suggestions" title="Suggested work" />
          {(suggestions.length > 0 || suggestionsLoading || suggestionsError) && (
            <SuggestionCard
              farmId={farmId}
              suggestions={suggestions}
              loading={suggestionsLoading}
              loadError={suggestionsError}
              prepareTask={prepareSuggestedTask}
              removeSuggestion={removeSuggestion}
              updateSuggestion={updateSuggestion}
            />
          )}
        </section>
      )}
      {plans.map((name) => (
        <section key={name}>
          <Heading eye="Active plan" title={name} count="Active" />
          <Plan
            title={name}
            goal="Plan goal recorded during task creation."
            progress={0}
            next="Begin the first task"
          />
          {tasks
            .filter((task) => task.plan === name)
            .map((task) => (
              <TaskRow
                farmId={farmId}
                key={task.id}
                task={task}
                approve={task.status === 'draft' ? () => approveDraft(task.id) : undefined}
              />
            ))}
        </section>
      ))}
      {planDrafts.length > 0 && (
        <section>
          <Heading eye="Preparation" title="Plan drafts" count={`${planDrafts.length} drafts`} />
          {planDrafts.map((task) => (
            <TaskRow
              farmId={farmId}
              key={task.id}
              task={task}
              approve={() => approveDraft(task.id)}
            />
          ))}
        </section>
      )}
      {standalone.length > 0 && (
        <section>
          <Heading eye="Other work" title="Standalone tasks" />
          {standalone.map((task) => (
            <TaskRow
              farmId={farmId}
              key={task.id}
              task={task}
              approve={task.status === 'draft' ? () => approveDraft(task.id) : undefined}
            />
          ))}
        </section>
      )}
      {(completedPlanNames.length > 0 || completedStandalone.length > 0) && (
        <section>
          <Heading
            eye="Farm work history"
            title="Completed work"
            count={`${completedPlanNames.length + completedStandalone.length} ${completedPlanNames.length + completedStandalone.length === 1 ? 'item' : 'items'}`}
          />
          {completedPlanNames.map((name) => {
            const completedTasks = tasks.filter(
              (task) => task.plan === name && task.status === 'completed',
            );
            return (
              <article className="completed-plan" key={`completed-${name}`}>
                <Heading
                  eye="Completed plan"
                  title={name}
                  count={`${completedTasks.length} ${completedTasks.length === 1 ? 'task' : 'tasks'}`}
                />
                {completedTasks.map((task) => (
                  <TaskRow
                    farmId={farmId}
                    key={task.id}
                    task={task}
                    open={() => openTask(task.id)}
                  />
                ))}
              </article>
            );
          })}
          {completedStandalone.length > 0 && (
            <div className="stack">
              <Heading eye="Completed standalone work" title="Standalone tasks" />
              {completedStandalone.map((task) => (
                <TaskRow farmId={farmId} key={task.id} task={task} open={() => openTask(task.id)} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
