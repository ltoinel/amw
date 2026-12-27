<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue';
import type { AiFailure } from '../api';

defineProps<{ failures: AiFailure[] }>();

const NAMES: Record<AiFailure['feature'], string> = { recommendation: 'AI recommendations', insights: 'AI insights' };
const time = (iso: string) => new Date(iso).toLocaleString();
</script>

<template>
  <section class="card notice" role="alert">
    <h2><TriangleAlert class="icon" aria-hidden="true" /> Claude is not answering</h2>
    <p v-for="failure in failures" :key="failure.feature">
      <strong>{{ NAMES[failure.feature] }}</strong>: failing since {{ time(failure.since) }}
      ({{ failure.count }} {{ failure.count === 1 ? 'call' : 'calls' }}, last on {{ time(failure.lastFailure) }}).
      <span class="muted">{{ failure.message }}</span>
    </p>
    <p class="muted">
      Check the credits and the API key in the
      <a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">Claude Console</a>.
      This message goes away with the next successful call.
    </p>
  </section>
</template>
