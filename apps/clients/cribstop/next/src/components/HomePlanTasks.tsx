'use client';

import { useState } from 'react';
import {
  HOME_PLAN_STAGES,
  HOME_PLAN_TASK_TITLE_MAX,
  type HomePlan,
  type HomePlanStage,
  type HomePlanTask,
} from '@cribstop/property-contracts';

/** Display names of the stages. The enum is the contract's. A new stage fails the type here. */
export const STAGE_LABEL: Record<HomePlanStage, string> = {
  looking: 'Looking',
  touring: 'Touring',
  under_contract: 'Under contract',
  moving: 'Moving',
  settled: 'Settled',
};

/** The home line of a plan. A home with no listing to show keeps its plan (#1167). */
export interface TaskActions {
  patch: (taskId: string, change: { done?: boolean; hidden?: boolean }) => void;
  add: (title: string) => void;
  remove: (taskId: string) => void;
}

const LINK_BUTTON = 'min-h-11 px-2 text-sm font-medium text-ink-muted underline';

/** The tasks of one plan, by stage. The text comes from the API. Nothing here is a task list. */
export default function HomePlanTasks({
  plan,
  busy,
  actions,
}: {
  plan: HomePlan;
  busy: boolean;
  actions: TaskActions;
}) {
  const [showHidden, setShowHidden] = useState(false);
  const [title, setTitle] = useState('');
  const hidden = plan.tasks.filter((task) => task.hidden).length;
  const shown = plan.tasks.filter((task) => showHidden || !task.hidden);

  return (
    <details className="mt-4 border-t border-surface-border pt-3">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">
        Tasks
      </summary>
      {HOME_PLAN_STAGES.map((stage) => {
        const tasks = shown.filter((task) => task.stage === stage);
        if (tasks.length === 0) return null;
        return (
          <section key={stage} aria-label={STAGE_LABEL[stage]} className="mt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              {STAGE_LABEL[stage]}
            </h3>
            <ul className="mt-1">
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} busy={busy} actions={actions} />
              ))}
            </ul>
          </section>
        );
      })}
      {hidden > 0 && (
        <button type="button" onClick={() => setShowHidden((v) => !v)} className={LINK_BUTTON}>
          {showHidden ? 'Hide the hidden tasks' : `Show hidden tasks (${hidden})`}
        </button>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = title.trim();
          if (!text) return;
          actions.add(text);
          setTitle('');
        }}
      >
        <label className="min-w-0 flex-1 text-sm font-medium text-ink">
          Add a task
          <input
            value={title}
            maxLength={HOME_PLAN_TASK_TITLE_MAX}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border px-3 text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !title.trim()}
          className="btn-secondary mt-6 min-h-11"
        >
          Add
        </button>
      </form>
    </details>
  );
}

function TaskRow({
  task,
  busy,
  actions,
}: {
  task: HomePlanTask;
  busy: boolean;
  actions: TaskActions;
}) {
  return (
    <li className="flex flex-wrap items-start gap-x-2 border-b border-surface-border/60 py-1 last:border-0">
      <label className="flex min-h-11 min-w-0 flex-1 items-start gap-3 py-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={task.done}
          disabled={busy}
          onChange={(event) => actions.patch(task.id, { done: event.target.checked })}
          className="mt-0.5 h-5 w-5 shrink-0"
        />
        <span className={task.hidden ? 'text-ink-muted' : undefined}>
          {task.title}
          {task.detail && <span className="mt-0.5 block text-ink-muted">{task.detail}</span>}
          {task.sourceUrl && (
            <a
              href={task.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 block underline"
            >
              Official source
            </a>
          )}
        </span>
      </label>
      <button
        type="button"
        disabled={busy}
        onClick={() => actions.patch(task.id, { hidden: !task.hidden })}
        className={LINK_BUTTON}
        aria-label={`${task.hidden ? 'Show again' : 'Hide'}: ${task.title}`}
      >
        {task.hidden ? 'Show again' : 'Hide'}
      </button>
      {task.kind === 'custom' && (
        <button
          type="button"
          disabled={busy}
          onClick={() => actions.remove(task.id)}
          className={LINK_BUTTON}
          aria-label={`Remove: ${task.title}`}
        >
          Remove
        </button>
      )}
    </li>
  );
}
