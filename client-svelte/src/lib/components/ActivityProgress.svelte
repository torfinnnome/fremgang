<script lang="ts">
  import { authFetch } from '$lib/auth';
  import type { Activity, TrainingEvent } from '$lib/types';
  import { m } from '../paraglide/messages.js';

  let {
    activities = [],
    events = [],
    onActivityChanged = () => {}
  }: {
    activities?: Activity[];
    events?: TrainingEvent[];
    onActivityChanged?: () => void;
  } = $props();

  let editingActivityId: number | null = $state(null);
  let editTargetCount: string = $state('');
  let error: string | null = $state(null);

  function linearRegression(data: { x: number, y: number }[]) {
    const n = data.length;
    if (n < 2) {
      return { slope: 0, intercept: 0 };
    }

    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    for (const point of data) {
      sumX += point.x;
      sumY += point.y;
      sumXY += point.x * point.y;
      sumXX += point.x * point.x;
    }

    const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;

    return { slope, intercept };
  }

  type Period = 'all' | 'year' | 'month' | 'week' | 'day';

  function periodStartDate(period: Period): Date {
    const now = new Date();
    switch (period) {
      case 'year':
        return new Date(now.getFullYear(), 0, 1);
      case 'month':
        return new Date(now.getFullYear(), now.getMonth(), 1);
      case 'week': {
        const day = now.getDay();
        const diff = now.getDate() - day + (day === 0 ? -6 : 1);
        const d = new Date(now);
        d.setDate(diff);
        d.setHours(0, 0, 0, 0);
        return d;
      }
      case 'day': {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        d.setHours(0, 0, 0, 0);
        return d;
      }
      default:
        return new Date(0);
    }
  }

  // Precompute all per-activity aggregates once per (activities, events, locale) change.
  let progressByActivity = $derived.by(() => {
    // Reference $m so this recomputes when locale changes (goalReached/noProgress strings).
    $m.goalReached;
    $m.noProgress;

    const eventsByActivity = new Map<number, TrainingEvent[]>();
    for (const e of events) {
      const arr = eventsByActivity.get(e.activity_id);
      if (arr) arr.push(e);
      else eventsByActivity.set(e.activity_id, [e]);
    }

    const periodStarts: Record<Period, number> = {
      all: 0,
      year: periodStartDate('year').getTime(),
      month: periodStartDate('month').getTime(),
      week: periodStartDate('week').getTime(),
      day: periodStartDate('day').getTime(),
    };
    const periods: Period[] = ['all', 'year', 'month', 'week', 'day'];

    const result = new Map<number, { progress: Record<Period, number>; estCompletion: string | null }>();

    for (const activity of activities) {
      const evs = eventsByActivity.get(activity.id) ?? [];
      const progress: Record<Period, number> = { all: 0, year: 0, month: 0, week: 0, day: 0 };

      for (const e of evs) {
        const t = new Date(e.timestamp).getTime();
        for (const p of periods) {
          if (t >= periodStarts[p]) progress[p] += e.count;
        }
      }

      let estCompletion: string | null = null;
      if (evs.length >= 2 && activity.target_count > 0) {
        const sorted = [...evs].sort(
          (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
        const first = new Date(sorted[0].timestamp);
        const cum: { x: number; y: number }[] = [];
        let total = 0;
        for (const e of sorted) {
          const d = new Date(e.timestamp);
          const days = Math.ceil((d.getTime() - first.getTime()) / 86400000);
          total += e.count;
          cum.push({ x: days, y: total });
        }
        const { slope, intercept } = linearRegression(cum);

        if (activity.target_count - total <= 0) {
          estCompletion = $m.goalReached;
        } else if (slope <= 0) {
          estCompletion = $m.noProgress;
        } else {
          const daysToCompletion = (activity.target_count - intercept) / slope;
          const completionDate = new Date(first);
          completionDate.setDate(first.getDate() + Math.ceil(daysToCompletion));
          estCompletion = completionDate.toISOString().slice(0, 10);
        }
      }

      result.set(activity.id, { progress, estCompletion });
    }

    return result;
  });

  async function handleUpdateTarget(activityId: number) {
    error = null;
    try {
      const activity = activities.find(act => act.id === activityId);
      if (!activity) {
        throw new Error('Activity not found');
      }

      const response = await authFetch(`/api/activities/${activityId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: activity.name, target_count: parseInt(editTargetCount) }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to update target');
      }

      editingActivityId = null;
      onActivityChanged();
    } catch (err: any) {
      error = err.message;
    }
  }

  function handleEditClick(activity: Activity) {
    editingActivityId = activity.id;
    editTargetCount = activity.target_count.toString();
  }

  function handleCancelEdit() {
    editingActivityId = null;
    error = null;
  }

  async function handleDeleteActivity(activityId: number) {
    if (!confirm($m.confirmDeleteActivity)) {
      return;
    }
    error = null;
    try {
      const response = await authFetch(`/api/activities/${activityId}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to delete activity');
      }

      onActivityChanged();
    } catch (err: any) {
      error = err.message;
    }
  }
</script>

<div>
  <h3>{$m.activityProgress}</h3>
  {#if error}
    <p style="color: var(--error-color);">{error}</p>
  {/if}

  <div class="activity-progress-table-container">
    <table style="width: 100%; border-collapse: collapse; margin-top: 1rem;">
      <thead>
        <tr style="border-bottom: 1px solid var(--on-surface-color);">
          <th style="padding: 0.5rem; text-align: left;">{$m.activityName}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.targetCount}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.missing}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.all}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.year}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.month}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.week}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.day}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.estCompletion}</th>
          <th style="padding: 0.5rem; text-align: left;">{$m.actions}</th>
        </tr>
      </thead>
      <tbody>
        {#each activities as activity (activity.id)}
          <tr style="border-bottom: 1px solid var(--border);">
            <td style="padding: 0.5rem;">{activity.name}</td>
            <td style="padding: 0.5rem;">
              {#if editingActivityId === activity.id}
                <input
                  type="number"
                  bind:value={editTargetCount}
                  min="0"
                  style="width: 80px; padding: 0.2rem;"
                />
              {:else}
                {activity.target_count}
              {/if}
            </td>
            <td style="padding: 0.5rem;">{activity.target_count > 0 ? activity.target_count - (progressByActivity.get(activity.id)?.progress.all ?? 0) : ''}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.progress.all ?? 0}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.progress.year ?? 0}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.progress.month ?? 0}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.progress.week ?? 0}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.progress.day ?? 0}</td>
            <td style="padding: 0.5rem;">{progressByActivity.get(activity.id)?.estCompletion ?? ''}</td>
            <td style="padding: 0.5rem;">
              {#if editingActivityId === activity.id}
                <button onclick={() => handleUpdateTarget(activity.id)}>{$m.updateTarget}</button>
                <button onclick={handleCancelEdit} style="margin-left: 0.5rem;">{$m.cancel}</button>
              {:else}
                <button onclick={() => handleEditClick(activity)}>{$m.edit}</button>
                <button onclick={() => handleDeleteActivity(activity.id)} style="margin-left: 0.5rem;">{$m.delete}</button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  <div class="activity-progress-cards-container">
    {#each activities as activity (activity.id)}
      <div class="activity-card">
        <h4 style="margin-top: 0; margin-bottom: 0.75rem;">{activity.name}</h4>
        <div class="activity-card-content">
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.targetCount}:</span>
            {#if editingActivityId === activity.id}
              <input
                type="number"
                bind:value={editTargetCount}
                min="0"
                style="width: 80px; padding: 0.2rem;"
              />
            {:else}
              <span>{activity.target_count}</span>
            {/if}
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.missing}:</span>
            <span>{activity.target_count > 0 ? activity.target_count - (progressByActivity.get(activity.id)?.progress.all ?? 0) : ''}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.all}:</span>
            <span>{progressByActivity.get(activity.id)?.progress.all ?? 0}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.year}:</span>
            <span>{progressByActivity.get(activity.id)?.progress.year ?? 0}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.month}:</span>
            <span>{progressByActivity.get(activity.id)?.progress.month ?? 0}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.week}:</span>
            <span>{progressByActivity.get(activity.id)?.progress.week ?? 0}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.day}:</span>
            <span>{progressByActivity.get(activity.id)?.progress.day ?? 0}</span>
          </div>
          <div class="activity-card-row">
            <span class="activity-card-label">{$m.estCompletion}:</span>
            <span>{progressByActivity.get(activity.id)?.estCompletion ?? ''}</span>
          </div>
          <div style="margin-top: 0.75rem; display: flex; gap: 0.5rem; flex-wrap: wrap;">
            {#if editingActivityId === activity.id}
              <button onclick={() => handleUpdateTarget(activity.id)}>{$m.updateTarget}</button>
              <button onclick={handleCancelEdit}>{$m.cancel}</button>
            {:else}
              <button onclick={() => handleEditClick(activity)}>{$m.edit}</button>
              <button onclick={() => handleDeleteActivity(activity.id)} style="margin-left: 0.5rem;">{$m.delete}</button>
            {/if}
          </div>
        </div>
      </div>
    {/each}
  </div>
</div>