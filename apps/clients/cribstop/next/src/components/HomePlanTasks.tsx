'use client';

import { useEffect, useRef, useState } from 'react';
import {
  HOME_PLAN_STAGES,
  HOME_PLAN_TASK_TITLE_MAX,
  type HomePlan,
  type HomePlanTask,
} from '@cribstop/property-contracts';
import { STAGE_LABEL } from '@/components/home-plan-stages';

/** Each action resolves true when the service took the change. It never rejects. */
export interface TaskActions {
  check: (taskId: string, done: boolean) => Promise<boolean>;
  hide: (taskId: string, hidden: boolean) => Promise<boolean>;
  add: (title: string) => Promise<boolean>;
  remove: (taskId: string) => Promise<boolean>;
}

const LINK_BUTTON = 'min-h-11 px-2 text-sm font-medium text-ink-muted underline';

/** An official source shows only as an https link. */
function httpsUrl(value: string | null): string | null {
  try {
    return value !== null && new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

/** The tasks of one plan, by stage. The text comes from the API. Nothing here is a task list. */
export default function HomePlanTasks({
  plan,
  title: home,
  actions,
}: {
  plan: HomePlan;
  title: string;
  actions: TaskActions;
}) {
  const [showHidden, setShowHidden] = useState(false);
  const [title, setTitle] = useState('');
  const root = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // After a hide or a remove, the row leaves the list. Focus moves to a task that stays.
  const focusNext = useRef<string | null | undefined>(undefined);
  const [, rerender] = useState(0);
  // Rows with a hide or a remove on its way, and an add on its way. A double click sends one call.
  const pending = useRef(new Set<string>());
  const adding = useRef(false);
  const hidden = plan.tasks.filter((task) => task.hidden).length;
  const shown = plan.tasks.filter((task) => showHidden || !task.hidden);
  const ordered = HOME_PLAN_STAGES.flatMap((stage) => shown.filter((task) => task.stage === stage));

  useEffect(() => {
    if (focusNext.current === undefined) return;
    const target = focusNext.current
      ? root.current?.querySelector<HTMLElement>(`[data-task-id="${focusNext.current}"] input`)
      : root.current?.querySelector<HTMLElement>('summary');
    focusNext.current = undefined;
    target?.focus();
  });

  /** Runs a change that removes a row from view, then focuses the next task, else the summary. */
  const leaving = async (task: HomePlanTask, run: () => Promise<boolean>) => {
    if (pending.current.has(task.id)) return;
    pending.current.add(task.id);
    // With hidden tasks shown, a hidden template task stays in the list and keeps its focus.
    const stays = showHidden && task.kind === 'template';
    const at = ordered.findIndex((t) => t.id === task.id);
    const next = [...ordered.slice(at + 1), ...ordered.slice(0, at).reverse()].find(
      (t) => !pending.current.has(t.id),
    );
    const taken = await run();
    pending.current.delete(task.id);
    if (!taken || stays) return;
    focusNext.current = next?.id ?? null;
    rerender((n) => n + 1);
  };

  return (
    <details ref={root} className="mt-4 border-t border-surface-border pt-3">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink">
        Tasks<span className="sr-only">{`, ${home}`}</span>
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
                <TaskRow
                  key={task.id}
                  planId={plan.id}
                  task={task}
                  home={home}
                  onCheck={(done) => void actions.check(task.id, done)}
                  onHide={() => void leaving(task, () => actions.hide(task.id, !task.hidden))}
                  onRemove={() => void leaving(task, () => actions.remove(task.id))}
                />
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
        onSubmit={async (event) => {
          event.preventDefault();
          const text = title.trim();
          if (!text || adding.current) return;
          adding.current = true;
          const added = await actions.add(text);
          adding.current = false;
          // The text stays when the call fails, so the user does not type it again.
          if (added) {
            setTitle('');
            field.current?.focus();
          }
        }}
      >
        <label className="min-w-0 flex-1 text-sm font-medium text-ink">
          Add a task
          <input
            ref={field}
            aria-label={`Add a task, ${home}`}
            value={title}
            maxLength={HOME_PLAN_TASK_TITLE_MAX}
            onChange={(event) => setTitle(event.target.value)}
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border px-3 text-sm"
          />
        </label>
        <button
          type="submit"
          aria-label={`Add task, ${home}`}
          className="btn-secondary mt-6 min-h-11"
        >
          Add
        </button>
      </form>
    </details>
  );
}

function TaskRow({
  planId,
  task,
  home,
  onCheck,
  onHide,
  onRemove,
}: {
  planId: string;
  task: HomePlanTask;
  home: string;
  onCheck: (done: boolean) => void;
  onHide: () => void;
  onRemove: () => void;
}) {
  const detailId = `${planId}-${task.id}-detail`;
  const source = httpsUrl(task.sourceUrl);
  return (
    <li data-task-id={task.id} className="border-b border-surface-border/60 py-1 last:border-0">
      <div className="flex flex-wrap items-start gap-x-2">
        <label className="flex min-h-11 min-w-0 flex-1 items-start gap-3 py-3 text-sm leading-5 text-ink">
          <input
            type="checkbox"
            checked={task.done}
            aria-describedby={task.detail ? detailId : undefined}
            onChange={(event) => onCheck(event.target.checked)}
            className="h-5 w-5 shrink-0 accent-brand"
          />
          <span className={task.hidden ? 'text-ink-muted' : undefined}>{task.title}</span>
        </label>
        <button
          type="button"
          onClick={onHide}
          className={LINK_BUTTON}
          aria-label={`${task.hidden ? 'Show again' : 'Hide'}: ${task.title}, ${home}`}
        >
          {task.hidden ? 'Show again' : 'Hide'}
        </button>
        {task.kind === 'custom' && (
          <button
            type="button"
            onClick={onRemove}
            className={LINK_BUTTON}
            aria-label={`Remove: ${task.title}, ${home}`}
          >
            Remove
          </button>
        )}
      </div>
      {task.detail && (
        <p id={detailId} className="pb-1 pl-8 text-sm text-ink-muted">
          {task.detail}
        </p>
      )}
      {source && (
        <a
          href={source}
          target="_blank"
          rel="noopener noreferrer"
          className="block pb-1 pl-8 text-sm underline"
        >
          Official source
        </a>
      )}
    </li>
  );
}
