<script lang="ts">
  import { Chart, BarController, CategoryScale, LinearScale, BarElement, Title, Legend, Tooltip } from 'chart.js';
  import { onDestroy } from 'svelte';
  import { theme } from '$lib/stores';
  import type { Activity } from '$lib/types';
  import { m } from '../paraglide/messages.js';

  // C6: Register only the components we use (not all of registerables).
  Chart.register(BarController, CategoryScale, LinearScale, BarElement, Title, Legend, Tooltip);

  type Period = 'last12Weeks' | 'year' | 'month' | 'week';

  let { activities = [], events = [] }: {
    activities?: Activity[];
    events?: any[];
  } = $props();

  let activityFilter: number | null = $state(null);
  let chartType: 'volume' | 'timeOfDay' = $state('volume');
  let timePeriod: Period = $state<Period>('last12Weeks');
  let timeOffset: number = $state(0);

  let volumeChartCanvas: HTMLCanvasElement = $state()!;
  let timeOfDayChartCanvas: HTMLCanvasElement = $state()!;
  let volumeChart: Chart | null = null;
  let timeOfDayChart: Chart | null = null;

  function navigatePrevious() {
    timeOffset--;
  }

  function navigateNext() {
    if (timeOffset < 0) {
      timeOffset++;
    }
  }

  function resetTimeOffset() {
    timeOffset = 0;
  }

  $effect(() => {
    timePeriod;
    timeOffset = 0;
  });

  let filteredEvents = $derived(activityFilter
    ? events.filter((e) => e.activity_id === activityFilter)
    : events);

  let allActivityNames = $derived(activities.reduce((acc: Record<number, string>, activity) => {
    acc[activity.id] = activity.name;
    return acc;
  }, {} as Record<number, string>));

  // ---- Theme-aware colors (C1) ----
  let chartColors = $derived.by(() => {
    $theme; // recompute when theme changes
    if (typeof document === 'undefined') {
      return { text: '#666', grid: 'rgba(0,0,0,0.08)' };
    }
    const style = getComputedStyle(document.body);
    const fg = style.color || '#666';
    // Derive a subtle gridline color from the border variable.
    const borderHsl = style.getPropertyValue('--border').trim();
    const grid = borderHsl ? `hsl(${borderHsl} / 0.4)` : 'rgba(0,0,0,0.08)';
    return { text: fg, grid };
  });

  // ---- Pure helpers (hoisted) ----
  function getMonday(date: Date): Date {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    d.setDate(diff);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function computeRefDate(period: Period, offset: number): Date {
    const now = new Date();
    const ref = new Date(now);
    if (period === 'week') {
      ref.setDate(now.getDate() + offset * 7);
    } else if (period === 'month') {
      ref.setMonth(now.getMonth() + offset);
    } else if (period === 'year') {
      ref.setFullYear(now.getFullYear() + offset);
    } else {
      ref.setDate(now.getDate() + offset * 7);
    }
    return ref;
  }

  const pad = (n: number) => n.toString().padStart(2, '0');

  // C5: Shared "is event in selected period?" logic — no more duplication.
  function inPeriod(d: Date, period: Period, ref: Date): boolean {
    if (period === 'year') {
      return d.getFullYear() === ref.getFullYear();
    }
    if (period === 'month') {
      return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
    }
    if (period === 'week') {
      const monday = getMonday(ref);
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      sunday.setHours(23, 59, 59, 999);
      return d >= monday && d <= sunday;
    }
    // last12Weeks
    const monday12WeeksAgo = getMonday(ref);
    monday12WeeksAgo.setDate(monday12WeeksAgo.getDate() - 11 * 7);
    const sundayRefWeek = new Date(getMonday(ref));
    sundayRefWeek.setDate(sundayRefWeek.getDate() + 6);
    sundayRefWeek.setHours(23, 59, 59, 999);
    return d >= monday12WeeksAgo && d <= sundayRefWeek;
  }

  // ---- Memoized chart data ----
  let refDate = $derived(computeRefDate(timePeriod, timeOffset));

  let volumeData = $derived.by(() => {
    filteredEvents.length;
    timePeriod;
    timeOffset;
    const period = timePeriod;
    const evs = filteredEvents;
    const ref = refDate;

    const volumeMap = new Map<string, number>();
    for (const event of evs) {
      const d = new Date(event.timestamp);
      if (!inPeriod(d, period, ref)) continue;
      let key: string;
      if (period === 'year') {
        key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      } else if (period === 'month' || period === 'week') {
        key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      } else {
        const em = getMonday(d);
        key = `${em.getFullYear()}-${pad(em.getMonth() + 1)}-${pad(em.getDate())}`;
      }
      volumeMap.set(key, (volumeMap.get(key) || 0) + event.count);
    }

    const sortedData: { date: string; reps: number }[] = [];
    if (period === 'week') {
      const monday = getMonday(ref);
      const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        sortedData.push({ date: dayNames[i], reps: volumeMap.get(key) || 0 });
      }
    } else if (period === 'month') {
      const year = ref.getFullYear();
      const month = ref.getMonth();
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      for (let day = 1; day <= daysInMonth; day++) {
        const d = new Date(year, month, day);
        const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        sortedData.push({ date: `${day}`, reps: volumeMap.get(key) || 0 });
      }
    } else if (period === 'year') {
      const year = ref.getFullYear();
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      for (let month = 0; month < 12; month++) {
        const key = `${year}-${pad(month + 1)}`;
        sortedData.push({ date: monthNames[month], reps: volumeMap.get(key) || 0 });
      }
    } else {
      const mondayRef = getMonday(ref);
      for (let i = 11; i >= 0; i--) {
        const monday = new Date(mondayRef);
        monday.setDate(mondayRef.getDate() - i * 7);
        const key = `${monday.getFullYear()}-${pad(monday.getMonth() + 1)}-${pad(monday.getDate())}`;
        sortedData.push({ date: `${monday.getMonth() + 1}/${monday.getDate()}`, reps: volumeMap.get(key) || 0 });
      }
    }
    return sortedData;
  });

  let timeOfDayData = $derived.by(() => {
    filteredEvents.length;
    timePeriod;
    timeOffset;
    const period = timePeriod;
    const evs = filteredEvents;
    const ref = refDate;

    const counts = new Array(24).fill(0);
    for (const event of evs) {
      const d = new Date(event.timestamp);
      if (inPeriod(d, period, ref)) {
        counts[d.getHours()] += event.count;
      }
    }
    return counts;
  });

  // C8: Empty-state detection
  let hasVolumeData = $derived(volumeData.some((r) => r.reps > 0));
  let hasTimeOfDayData = $derived(timeOfDayData.some((c) => c > 0));

  // C4: Period descriptor for titles
  let periodLabel = $derived.by(() => {
    const ref = refDate;
    if (timePeriod === 'week') {
      const monday = getMonday(ref);
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
      return `${monday.toLocaleDateString(undefined, opts)} - ${sunday.toLocaleDateString(undefined, opts)}`;
    }
    if (timePeriod === 'month') {
      return ref.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    if (timePeriod === 'year') {
      return `${ref.getFullYear()}`;
    }
    return $m.last12Weeks;
  });

  function baseOptions(titleText: string): any {
    const colors = chartColors;
    return {
      responsive: true,
      maintainAspectRatio: false,
      color: colors.text,
      scales: {
        x: {
          beginAtZero: true,
          stacked: true,
          ticks: { color: colors.text, font: { size: 16 } },
          grid: { color: colors.grid },
        },
        y: {
          beginAtZero: true,
          stacked: true,
          ticks: { color: colors.text, font: { size: 16 } },
          grid: { color: colors.grid },
        },
      },
      plugins: {
        title: { display: true, text: titleText, color: colors.text, font: { size: 20, weight: 'bold' } },
        legend: { labels: { color: colors.text, font: { size: 16 } } },
      },
    };
  }

  $effect(() => {
    if (chartType !== 'volume' || !volumeChartCanvas) return;
    timePeriod; timeOffset; filteredEvents.length; activityFilter; $theme;
    const data = volumeData;
    const totalReps = data.reduce((s, r) => s + r.reps, 0);
    const labels = data.map((r) => r.date);
    const values = data.map((r) => r.reps);
    const label = `${$m.totalReps} (${totalReps})`;
    const activityName = activityFilter ? allActivityNames[activityFilter] : $m.allActivities;
    const title = `${activityName} - ${$m.workoutVolumeTitle} (${periodLabel})`;

    if (!volumeChart) {
      volumeChart = new Chart(volumeChartCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label,
            data: values,
            backgroundColor: 'rgba(75, 192, 192, 0.6)',
            borderColor: 'rgba(75, 192, 192, 1)',
            borderWidth: 1,
          }],
        },
        options: baseOptions(title),
      });
    } else {
      volumeChart.data.labels = labels;
      volumeChart.data.datasets[0].data = values;
      volumeChart.data.datasets[0].label = label;
      const colors = chartColors;
      (volumeChart.options.plugins as any).title.text = title;
      (volumeChart.options.plugins as any).title.color = colors.text;
      (volumeChart.options.plugins as any).legend.labels.color = colors.text;
      (volumeChart.options.scales as any).x.ticks.color = colors.text;
      (volumeChart.options.scales as any).y.ticks.color = colors.text;
      (volumeChart.options.scales as any).x.grid.color = colors.grid;
      (volumeChart.options.scales as any).y.grid.color = colors.grid;
      volumeChart.update();
    }
  });

  $effect(() => {
    if (chartType !== 'timeOfDay' || !timeOfDayChartCanvas) return;
    timePeriod; timeOffset; filteredEvents.length; activityFilter; $theme;
    const data = timeOfDayData;
    const totalReps = data.reduce((s, c) => s + c, 0);
    const labels = Array.from({ length: 24 }, (_, i) => `${i}:00`);
    const label = `${$m.repsPerEvent} (${totalReps})`;
    const activityName = activityFilter ? allActivityNames[activityFilter] : $m.allActivities;
    const title = `${activityName} - ${$m.timeOfDayTitle} (${periodLabel})`;

    if (!timeOfDayChart) {
      timeOfDayChart = new Chart(timeOfDayChartCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label,
            data,
            backgroundColor: 'rgba(153, 102, 255, 0.6)',
            borderColor: 'rgba(153, 102, 255, 1)',
            borderWidth: 1,
          }],
        },
        options: baseOptions(title),
      });
    } else {
      timeOfDayChart.data.datasets[0].data = data;
      timeOfDayChart.data.datasets[0].label = label;
      const colors = chartColors;
      (timeOfDayChart.options.plugins as any).title.text = title;
      (timeOfDayChart.options.plugins as any).title.color = colors.text;
      (timeOfDayChart.options.plugins as any).legend.labels.color = colors.text;
      (timeOfDayChart.options.scales as any).x.ticks.color = colors.text;
      (timeOfDayChart.options.scales as any).y.ticks.color = colors.text;
      (timeOfDayChart.options.scales as any).x.grid.color = colors.grid;
      (timeOfDayChart.options.scales as any).y.grid.color = colors.grid;
      timeOfDayChart.update();
    }
  });

  onDestroy(() => {
    if (volumeChart) volumeChart.destroy();
    if (timeOfDayChart) timeOfDayChart.destroy();
  });
</script>

<div class="charts-container">
  <h3>{$m.charts}</h3>
  <div class="chart-controls">
    <div class="chart-control-group">
      <label for="activityFilter">{$m.selectActivityToView}:</label>
      <select id="activityFilter" bind:value={activityFilter}>
        <option value={null}>{$m.all}</option>
        {#each activities as activity}
          <option value={activity.id}>{activity.name}</option>
        {/each}
      </select>
    </div>

    <div class="chart-control-group">
      <span class="chart-control-label">{$m.chartType}:</span>
      <div class="chart-buttons">
        <button onclick={() => chartType = 'volume'} disabled={chartType === 'volume'}>{$m.volume}</button>
        <button onclick={() => chartType = 'timeOfDay'} disabled={chartType === 'timeOfDay'}>{$m.timeOfDay}</button>
      </div>
    </div>

    <div class="chart-control-group">
      <span class="chart-control-label">{$m.period}:</span>
      <div class="chart-buttons">
        <button onclick={() => timePeriod = 'week'} disabled={timePeriod === 'week'}>{$m.week}</button>
        <button onclick={() => timePeriod = 'month'} disabled={timePeriod === 'month'}>{$m.month}</button>
        <button onclick={() => timePeriod = 'year'} disabled={timePeriod === 'year'}>{$m.year}</button>
        <button onclick={() => timePeriod = 'last12Weeks'} disabled={timePeriod === 'last12Weeks'}>{$m.last12Weeks}</button>
      </div>
    </div>

    <div class="chart-control-group">
      <span class="chart-control-label">{$m.navigate}:</span>
      <div class="chart-buttons">
        <button onclick={navigatePrevious}>{$m.previous}</button>
        <button onclick={resetTimeOffset} disabled={timeOffset === 0}>{$m.current}</button>
        <button onclick={navigateNext} disabled={timeOffset >= 0}>{$m.next}</button>
      </div>
    </div>
  </div>

  {#if chartType === 'volume'}
    {#if hasVolumeData}
      <figure role="img" aria-label={`${$m.workoutVolumeTitle} (${periodLabel})`} style="margin:0;">
        <div class="chart-placeholder" style="height: 300px;">
          <canvas bind:this={volumeChartCanvas}></canvas>
        </div>
      </figure>
    {:else}
      <p class="chart-empty">{$m.noDataForPeriod}</p>
    {/if}
  {:else if chartType === 'timeOfDay'}
    {#if hasTimeOfDayData}
      <figure role="img" aria-label={`${$m.timeOfDayTitle} (${periodLabel})`} style="margin:0;">
        <div class="chart-placeholder" style="height: 300px;">
          <canvas bind:this={timeOfDayChartCanvas}></canvas>
        </div>
      </figure>
    {:else}
      <p class="chart-empty">{$m.noDataForPeriod}</p>
    {/if}
  {/if}
</div>

<style>
  select {
    font-weight: 400;
  }

  .chart-empty {
    text-align: center;
    padding: 2rem;
    color: hsl(var(--muted-foreground));
    font-size: 1.05rem;
  }
</style>
