<script lang="ts">
  import { Chart, registerables } from 'chart.js';
  import { onDestroy } from 'svelte';
  import type { Activity } from '$lib/types';
  import { m } from '../paraglide/messages.js';

  Chart.register(...registerables);

  type Period = 'all' | 'year' | 'month' | 'week';

  let { activities = [], events = [] }: {
    activities?: Activity[];
    events?: any[];
  } = $props();

  let activityFilter: number | null = $state(null);
  let chartType: 'volume' | 'timeOfDay' = $state('volume');
  let timePeriod: Period = $state<Period>('all');
  let timeOffset: number = $state(0); // 0 = current period, -1 = previous period, etc.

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

  // Reset offset when period changes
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

  // ---- Pure helpers (hoisted, no per-render allocation) ----
  function getMonday(date: Date): Date {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Adjust when day is Sunday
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
      ref.setDate(now.getDate() + offset * 7); // 'all' navigates by weeks
    }
    return ref;
  }

  // ---- Memoized chart data (computed once per dependency change) ----
  let refDate = $derived(computeRefDate(timePeriod, timeOffset));

  let volumeData = $derived.by(() => {
    // touch tracked deps explicitly
    filteredEvents.length;
    timePeriod;
    timeOffset;
    const period = timePeriod;
    const events = filteredEvents;
    const ref = refDate;

    const volumeMap = new Map<string, number>();
    const pad = (n: number) => n.toString().padStart(2, '0');

    for (const event of events) {
      const d = new Date(event.timestamp);
      let key = '';
      let include = false;

      if (period === 'year') {
        if (d.getFullYear() === ref.getFullYear()) {
          key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
          include = true;
        }
      } else if (period === 'month') {
        if (d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth()) {
          key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          include = true;
        }
      } else if (period === 'week') {
        const monday = getMonday(ref);
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        sunday.setHours(23, 59, 59, 999);
        if (d >= monday && d <= sunday) {
          key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          include = true;
        }
      } else {
        const monday12WeeksAgo = getMonday(ref);
        monday12WeeksAgo.setDate(monday12WeeksAgo.getDate() - 11 * 7);
        const sundayRefWeek = new Date(getMonday(ref));
        sundayRefWeek.setDate(sundayRefWeek.getDate() + 6);
        sundayRefWeek.setHours(23, 59, 59, 999);
        if (d >= monday12WeeksAgo && d <= sundayRefWeek) {
          const em = getMonday(d);
          key = `${em.getFullYear()}-${pad(em.getMonth() + 1)}-${pad(em.getDate())}`;
          include = true;
        }
      }

      if (include) volumeMap.set(key, (volumeMap.get(key) || 0) + event.count);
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
    const events = filteredEvents;
    const ref = refDate;

    const counts = new Array(24).fill(0);
    for (const event of events) {
      const d = new Date(event.timestamp);
      let include = false;

      if (period === 'year') {
        include = d.getFullYear() === ref.getFullYear();
      } else if (period === 'month') {
        include = d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
      } else if (period === 'week') {
        const monday = getMonday(ref);
        const sunday = new Date(monday);
        sunday.setDate(monday.getDate() + 6);
        sunday.setHours(23, 59, 59, 999);
        include = d >= monday && d <= sunday;
      } else {
        const monday12WeeksAgo = getMonday(ref);
        monday12WeeksAgo.setDate(monday12WeeksAgo.getDate() - 11 * 7);
        const sundayRefWeek = new Date(getMonday(ref));
        sundayRefWeek.setDate(sundayRefWeek.getDate() + 6);
        sundayRefWeek.setHours(23, 59, 59, 999);
        include = d >= monday12WeeksAgo && d <= sundayRefWeek;
      }

      if (include) counts[d.getHours()] += event.count;
    }
    return counts;
  });

  function baseOptions(titleText: string): any {
    return {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { beginAtZero: true, stacked: true, ticks: { font: { size: 16 } } },
        y: { beginAtZero: true, stacked: true, ticks: { font: { size: 16 } } },
      },
      plugins: {
        title: { display: true, text: titleText, font: { size: 20, weight: 'bold' } },
        legend: { labels: { font: { size: 16 } } },
      },
    };
  }

  $effect(() => {
    if (chartType !== 'volume' || !volumeChartCanvas) return;
    timePeriod; timeOffset; filteredEvents.length; activityFilter;
    const data = volumeData;
    const totalReps = data.reduce((s, r) => s + r.reps, 0);
    const labels = data.map((r) => r.date);
    const values = data.map((r) => r.reps);
    const label = `${$m.totalReps} (${totalReps})`;
    const title = `${activityFilter ? allActivityNames[activityFilter] : $m.allActivities} - ${$m.workoutVolumeTitle}`;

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
      (volumeChart.options.plugins as any).title.text = title;
      volumeChart.update();
    }
  });

  $effect(() => {
    if (chartType !== 'timeOfDay' || !timeOfDayChartCanvas) return;
    timePeriod; timeOffset; filteredEvents.length; activityFilter;
    const data = timeOfDayData;
    const totalReps = data.reduce((s, c) => s + c, 0);
    const labels = Array.from({ length: 24 }, (_, i) => `${i}:00`);
    const label = `${$m.repsPerEvent} (${totalReps})`;
    const title = `${activityFilter ? allActivityNames[activityFilter] : $m.allActivities} - ${$m.timeOfDayTitle}`;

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
      (timeOfDayChart.options.plugins as any).title.text = title;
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
        <button onclick={() => timePeriod = 'all'} disabled={timePeriod === 'all'}>{$m.all}</button>
      </div>
    </div>

    <div class="chart-control-group">
      <span class="chart-control-label">{$m.navigate}:</span>
      <div class="chart-buttons">
        <button onclick={navigatePrevious}>{$m.previous}</button>
        <button onclick={resetTimeOffset} disabled={timeOffset === 0}>Current</button>
        <button onclick={navigateNext} disabled={timeOffset >= 0}>{$m.next}</button>
      </div>
    </div>
  </div>

  {#if chartType === 'volume'}
    <div class="chart-placeholder" style="height: 300px;">
      <canvas bind:this={volumeChartCanvas}></canvas>
    </div>
  {:else if chartType === 'timeOfDay'}
    <div class="chart-placeholder" style="height: 300px;">
      <canvas bind:this={timeOfDayChartCanvas}></canvas>
    </div>
  {/if}
</div>

<style>
  select {
    font-weight: 400;
  }
</style>