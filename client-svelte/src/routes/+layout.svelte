<script lang="ts">
  import '../app.css';
  import Header from '$lib/components/Header.svelte';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { theme, isAuthenticated } from '$lib/stores';
  import { token } from '$lib/auth';
  import { m } from '$lib/paraglide/messages.js';

  onMount(() => {
    const storedToken = localStorage.getItem('token');
    if (storedToken) {
      token.set(storedToken);
    }

    const unsubscribe = token.subscribe(value => {
      isAuthenticated.set(!!value);
      if (!value) {
        goto('/login');
      }
    });

    return unsubscribe;
  });

  theme.subscribe(value => {
    if (typeof document !== 'undefined') {
      document.body.className = value;
    }
  });
</script>

<svelte:head>
  <title>{$m.appName}</title>
</svelte:head>

{#if $isAuthenticated}
  <Header />

  {#key $theme}
    <main style="padding: 2rem;">
      <slot />
    </main>
  {/key}
{:else}
  <slot />
{/if}