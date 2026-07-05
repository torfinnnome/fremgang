<script lang="ts">
  import Papa from 'papaparse';
  import { m } from '../paraglide/messages.js';
  import type { TrainingEvent } from '$lib/types';

  let { activities, events = [] }: {
    activities: { id: number; name: string }[];
    events?: TrainingEvent[];
  } = $props();

  let error: string | null = $state(null);

  function exportToCsv() {
    error = null;
    try {
      const dataToExport = events.map((event) => ({
        activity_name: activities.find(a => a.id === event.activity_id)?.name || 'Unknown',
        count: event.count,
        timestamp: event.timestamp,
      }));

      const csv = Papa.unparse(dataToExport);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.setAttribute('download', 'fremgang_events.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err: any) {
      error = err.message;
    }
  }
</script>

<button onclick={exportToCsv} style="padding: 0.5rem;">
  {$m.exportCSV}
</button>

{#if error}
  <p style="color: var(--error-color);">{error}</p>
{/if}
